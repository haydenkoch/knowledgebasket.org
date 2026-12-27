const pattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Whether the database can look this id up without failing. */
export const isUuid = (id: string) => pattern.test(id);
