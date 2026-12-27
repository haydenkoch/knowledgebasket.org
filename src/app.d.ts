import '../ingestion/worker-configuration';
import type { User, Session } from 'better-auth/minimal';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Locals {
			user?: User & { role: string };
			session?: Session;
		}

		// interface Error {}
		// interface PageData {}
		interface PageState {
			/** A staff review item covers its list on a phone. */
			reviewing?: boolean;
		}
		interface Platform {
			env: Env;
		}
	}
}

export {};
