export const stageKeys = (key) => ({ customer: `${key}:customer`, order: `${key}:order`, invoice: `${key}:invoice`, publish: `${key}:publish` });
export function newLifecycle(fingerprint, quote) { return { fingerprint, quote, stage: 'quoted', createdAt: Date.now() }; }
export function advance(record, stage, fields) { return { ...record, ...fields, stage, updatedAt: Date.now() }; }
