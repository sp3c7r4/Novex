/* @info - Cursor (keyset) pagination for lists that grow without a bound.
   The cursor is the last row's (sort time, id) in an opaque string, so the
   next page starts exactly after it: one index range read per page instead of
   an OFFSET scan. Use with orderBy(desc(time), desc(id)) and limit(size + 1)
   so the extra row tells you whether another page exists. */

export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 100;

const encode = (value: string) =>
	btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const decode = (value: string) => {
	const padded = value.replace(/-/g, "+").replace(/_/g, "/");
	return atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
};

export interface ICursor {
	at: Date;
	id: string;
}

export const encodeCursor = (at: Date, id: string): string =>
	encode(`${at.getTime()}|${id}`);

/* A missing or unreadable cursor means "first page", never an error. */
export const decodeCursor = (raw?: string | null): ICursor | null => {
	if (!raw) return null;
	try {
		const [ms, id] = decode(raw).split("|");
		const at = new Date(Number(ms));
		if (!id || Number.isNaN(at.getTime())) return null;
		return { at, id };
	} catch {
		return null;
	}
};

/* A bad ?limit is a client mistake, so clamp it rather than answer 500. */
export const pageLimit = (raw?: string | null): number => {
	const size = Number(raw);
	if (!Number.isFinite(size) || size < 1) return PAGE_DEFAULT;
	return Math.min(Math.floor(size), PAGE_MAX);
};
