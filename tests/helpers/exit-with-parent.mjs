// Loaded first by every test worker and test dev server. When Vitest is killed, nothing stops the
// processes it started: a worker then spins at full CPU and keeps taking memory, and a dev server
// stays up. Each one exits when the connection to its parent closes instead.
// Vitest replaces `process.exit` in its workers, so keep the real one.
const exit = process.exit.bind(process);
process.once('disconnect', () => exit());
