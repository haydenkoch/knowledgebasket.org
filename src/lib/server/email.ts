import { getRequestEvent } from '$app/server';
import { env } from '$env/dynamic/private';

export async function sendMail(message: {
	to: string;
	subject: string;
	html: string;
	text?: string;
}): Promise<void> {
	if (import.meta.env.DEV) {
		const local = await import('./email-local');
		return local.sendMail(message);
	}
	const from = env.EMAIL_FROM;
	const mailer = getRequestEvent().platform?.env.EMAIL;
	if (!mailer || !from) throw new Error('Email delivery is not configured');
	await mailer.send({ from, ...message });
}

/** Whether this deployment can send mail at all. The same answer for every address. */
export function emailDeliveryConfigured(): boolean {
	if (import.meta.env.DEV) return true;
	return Boolean(getRequestEvent().platform?.env.EMAIL && env.EMAIL_FROM?.trim());
}

/** Escapes text for mail HTML: names and addresses come from members. */
export function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}
