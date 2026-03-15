/** Generate a short unique id for list keys */
export const uid = () => Math.random().toString(36).slice(2, 8);
