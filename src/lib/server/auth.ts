import { betterAuth } from 'better-auth/minimal';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins/admin';
import { adminAc, userAc } from 'better-auth/plugins/admin/access';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { getRequestEvent } from '$app/server';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { user as userTable } from '$lib/server/db/schema';
import { claimAccountAddress, revokeOpenInvitesTo, sameAddress } from '$lib/server/invite-address';
import { buildDeletedEmail } from '$lib/server/privacy';
import { emailDeliveryConfigured, escapeHtml, sendMail } from '$lib/server/email';
import { resolveRuntimeOrigin } from '$lib/server/runtime-config';

/**
 * Better Auth reports success for sign-up and password reset whether or not the mail
 * went out, and a failure can only happen for some addresses, so telling the person
 * would reveal which addresses have accounts. Log it (no address) and let the page's
 * "try again if nothing arrives" copy cover it.
 */
async function sendAccountMail(kind: string, message: Parameters<typeof sendMail>[0]) {
	try {
		await sendMail(message);
	} catch (error) {
		console.error(
			`[auth] Could not send the ${kind} email (${error instanceof Error ? error.name : 'error'}).`
		);
	}
}

const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
const runtimeOrigin = resolveRuntimeOrigin() ?? 'http://localhost:5173';

export const googleAuthEnabled = Boolean(googleClientId && googleClientSecret);

/** Endpoints whose only use is a mail. The forms check first; this covers direct calls. */
const MAIL_ENDPOINTS = new Set([
	'/sign-up/email',
	'/request-password-reset',
	'/send-verification-email',
	'/change-email'
]);

// An invite names an address, not an account. When an address leaves an account (an email
// change through the confirmation links, an admin edit, an admin removal), the open invites
// sent to it are cancelled in the same transaction as the write, with the address locked
// (invite-address.ts), so a failed write keeps them and an invite issued meanwhile waits.
// Erasure does the same itself (privacy.ts).
//
// Better Auth 1.7.30 runs these email writes outside any transaction and calls the update hook
// before it opens one, so the hook only records which account and previous address the write is
// for; the adapter below does the locking, the cancelling and the write together. Admin edits
// take the same path, so one that lands after an erasure is refused instead of refilling the row.

type AuthAdapter = ReturnType<ReturnType<typeof drizzleAdapter>>;
type TransactionAdapter = Parameters<Parameters<AuthAdapter['transaction']>[0]>[0];
type EmailWrite = { userId: string; previous?: string };

/** Each pending checked write, keyed by the data object Better Auth hands the hook and the adapter. */
const userWrites = new WeakMap<object, EmailWrite>();
/** The Drizzle transaction under each Better Auth transaction, for the hooks that run inside it. */
const authTransactions = new AsyncLocalStorage<
	Parameters<Parameters<typeof db.transaction>[0]>[0]
>();

const authDb = new Proxy(db, {
	get(target, property) {
		if (property !== 'transaction') return Reflect.get(target, property);
		const transaction: typeof db.transaction = (run, config) =>
			db.transaction((tx) => authTransactions.run(tx, () => run(tx)), config);
		return transaction;
	}
});

const emailChangeFailed = () =>
	new APIError('INTERNAL_SERVER_ERROR', {
		message: "We couldn't change this email. Please try again."
	});

/** A base64url segment of a signed link, read as UTF-8 like Better Auth reads it. */
function decodeSegment(segment: string): unknown {
	const binary = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
	return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
}

const accountErased = () =>
	new APIError('BAD_REQUEST', { message: 'This account was erased and cannot be changed.' });

/**
 * The account a Better Auth user write is for, if it is an email change (only these two
 * endpoints make one) or an admin edit.
 */
function userWriteFor(
	ctx: { path?: string; query?: unknown; body?: unknown } | null
): EmailWrite | undefined {
	if (ctx?.path?.startsWith('/admin/')) {
		const userId = (ctx.body as { userId?: unknown })?.userId;
		return typeof userId === 'string' ? { userId } : undefined;
	}
	if (ctx?.path !== '/verify-email') return undefined;
	// Better Auth checked this link's signature before it reached the write.
	try {
		const token = String((ctx.query as { token?: unknown })?.token);
		const { userId, email, updateTo } = decodeSegment(token.split('.')[1]) as Record<
			string,
			unknown
		>;
		// A link without a new address only confirms the one the account has.
		if (updateTo === undefined) return undefined;
		return typeof userId === 'string' && typeof email === 'string'
			? { userId, previous: email }
			: undefined;
	} catch {
		return undefined;
	}
}

function idOf(where: { field: string; value: unknown }[]) {
	const [only] = where;
	return where.length === 1 && only.field === 'id' && typeof only.value === 'string'
		? only.value
		: undefined;
}

/**
 * Better Auth's adapter, except that a user's email is only ever written inside a transaction
 * that first locks the address it held, checks it is still the one the request was checked
 * against, and cancels the invites sent to it.
 */
function guardEmailWrites<A extends TransactionAdapter>(
	adapter: A,
	transaction?: AuthAdapter['transaction']
): A {
	return {
		...adapter,
		updateMany: async (args: Parameters<A['updateMany']>[0]) => {
			if (args.model === 'user' && 'email' in args.update) throw emailChangeFailed();
			return adapter.updateMany(args);
		},
		update: async (args: Parameters<A['update']>[0]) => {
			const data = args.update as Record<string, unknown>;
			if (args.model !== 'user') return adapter.update(args);
			const write = userWrites.get(data);
			const next = 'email' in data ? data.email : undefined;
			if (!write && next === undefined) return adapter.update(args);
			const userId = idOf(args.where);
			if (
				!write ||
				!userId ||
				write.userId !== userId ||
				(next !== undefined && typeof next !== 'string')
			)
				throw emailChangeFailed();
			const run = async (target: TransactionAdapter) => {
				const tx = authTransactions.getStore();
				if (!tx) throw emailChangeFailed();
				const [held] =
					next === undefined
						? await tx.select().from(userTable).where(eq(userTable.id, userId)).for('update')
						: [await claimAccountAddress(tx, userId)];
				if (!held) throw emailChangeFailed();
				if (held.email === buildDeletedEmail(userId)) throw accountErased();
				if (next === undefined) return target.update(args);
				// The link was checked against the address before this lock; a change or an erasure
				// that committed since must win.
				if (write.previous !== undefined && !(await sameAddress(tx, held.email, write.previous)))
					throw new APIError('BAD_REQUEST', { message: 'This link is no longer valid.' });
				if (!(await sameAddress(tx, held.email, next))) await revokeOpenInvitesTo(tx, held.email);
				return target.update(args);
			};
			// Outside a transaction, open one; inside Better Auth's, join it.
			return transaction ? transaction(run) : run(adapter);
		}
	};
}

function guardAdapter(adapter: AuthAdapter): AuthAdapter {
	// Better Auth finds the adapter's schema check by the adapter object itself, so the guard
	// goes onto that object rather than a copy.
	const original = { ...adapter };
	return Object.assign(adapter, {
		...guardEmailWrites(original, original.transaction),
		transaction: (run: Parameters<AuthAdapter['transaction']>[0]) =>
			original.transaction((trx) => run(guardEmailWrites(trx)))
	});
}

const authDatabase = drizzleAdapter(authDb, { provider: 'pg', transaction: true });

export const auth = betterAuth({
	baseURL: runtimeOrigin,
	trustedOrigins: [runtimeOrigin],
	secret: env.BETTER_AUTH_SECRET,
	rateLimit: { enabled: !dev },
	// Transactions keep multi-step writes atomic, e.g. a password reset consumes its
	// token and writes the new password together, so a failed write keeps the link valid.
	database: (options: Parameters<typeof authDatabase>[0]) => guardAdapter(authDatabase(options)),
	hooks: {
		// Without mail a sign-up can never be verified and a reset never arrives.
		before: createAuthMiddleware(async (ctx) => {
			if (MAIL_ENDPOINTS.has(ctx.path) && !emailDeliveryConfigured())
				throw new APIError('SERVICE_UNAVAILABLE', {
					message: "We can't send email right now. Please try again in a few minutes."
				});
		})
	},
	databaseHooks: {
		user: {
			update: {
				before: async (data, ctx) => {
					const write = userWriteFor(ctx);
					if (write) userWrites.set(data, write);
					else if ('email' in data) throw emailChangeFailed();
				}
			},
			delete: {
				// Better Auth removes a user inside a transaction; cancel in it, so both happen or neither.
				before: async (deleted) => {
					const tx = authTransactions.getStore();
					if (!tx) throw emailChangeFailed();
					const held = await claimAccountAddress(tx, deleted.id);
					// The erasure's file cleanup, and any requeue for a late upload, find their request
					// by this row's id; removing the row would orphan it.
					if (held?.email === buildDeletedEmail(deleted.id)) throw accountErased();
					if (held) await revokeOpenInvitesTo(tx, held.email);
				}
			}
		}
	},
	advanced: {
		ipAddress: {
			ipAddressHeaders: ['cf-connecting-ip']
		}
	},
	account: {
		accountLinking: {
			enabled: true,
			// Never attach Google to an existing account by matching email. Otherwise
			// someone who pre-registers a victim's address with a password keeps access
			// once the victim signs in with Google (GHSA-g38m-r43w-p2q7). Signed-in users
			// can still link Google explicitly from account settings.
			disableImplicitLinking: true,
			trustedProviders: ['google'],
			allowDifferentEmails: false
		}
	},
	emailAndPassword: {
		enabled: true,
		requireEmailVerification: true,
		// A reset usually means the password leaked, so sign out every existing session.
		revokeSessionsOnPasswordReset: true,
		sendResetPassword: async ({ user, url }) => {
			await sendAccountMail('password reset', {
				to: user.email,
				subject: 'Reset your Knowledge Basket password',
				html: `
					<p>Hi ${escapeHtml(user.name || user.email)},</p>
					<p>Click the link below to reset your password. This link expires in 1 hour.</p>
					<p><a href="${escapeHtml(url)}" style="color:#2761ce;font-weight:600;text-decoration:none">${escapeHtml(url)}</a></p>
					<p>If you didn't request a password reset, you can ignore this email.</p>
				`
			});
		}
	},
	emailVerification: {
		sendOnSignUp: true,
		sendVerificationEmail: async ({ user, url }) => {
			await sendAccountMail('verification', {
				to: user.email,
				subject: 'Verify your Knowledge Basket email',
				html: `
					<p>Hi ${escapeHtml(user.name || user.email)},</p>
					<p>Click the link below to verify your email address.</p>
					<p><a href="${escapeHtml(url)}" style="color:#2761ce;font-weight:600;text-decoration:none">${escapeHtml(url)}</a></p>
					<p>If you didn't create an account, you can ignore this email.</p>
				`
			});
		}
	},
	socialProviders: googleAuthEnabled
		? {
				google: {
					clientId: googleClientId!,
					clientSecret: googleClientSecret!,
					scope: ['email', 'profile'],
					prompt: 'select_account',
					overrideUserInfoOnSignIn: false
				}
			}
		: undefined,
	user: {
		changeEmail: {
			enabled: true,
			sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
				await sendMail({
					to: user.email,
					subject: 'Confirm your new Knowledge Basket email',
					html: `
						<p>Hi ${escapeHtml(user.name || user.email)},</p>
						<p>We received a request to change the email on your Knowledge Basket account to <strong>${escapeHtml(newEmail)}</strong>.</p>
						<p>To confirm this change, click the link below. This link expires in 1 hour.</p>
						<p><a href="${escapeHtml(url)}" style="color:#2761ce;font-weight:600;text-decoration:none">${escapeHtml(url)}</a></p>
						<p>If you didn't request this, you can safely ignore this email — your account will stay on the current address.</p>
					`
				});
			}
		}
	},
	plugins: [
		admin({
			defaultRole: 'contributor',
			adminRoles: ['admin'],
			bannedUserMessage:
				'Your Knowledge Basket account has been disabled. Please contact support if you believe this is an error.',
			roles: {
				contributor: userAc,
				moderator: userAc,
				admin: adminAc
			}
		}),
		sveltekitCookies(getRequestEvent)
	]
});
