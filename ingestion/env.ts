// Shared server modules use SvelteKit's dynamic env imports. The standalone
// Worker gets string vars and secrets through nodejs_compat.
export const env = process.env;
