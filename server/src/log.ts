/** Plain line logging to stdout/stderr (journald adds timestamps). */
export const log = {
  info: (message: string) => console.log(`INFO: ${message}`),
  warn: (message: string) => console.warn(`WARNING: ${message}`),
  error: (message: string) => console.error(`ERROR: ${message}`),
};
