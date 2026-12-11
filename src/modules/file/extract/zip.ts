import { ExtractError } from "./types";

/* @info - Just enough ZIP to read DOCX and PPTX (both are ZIP files): find
   the central directory, then inflate the entries we ask for with the
   platform's DecompressionStream. ZIP64 and encrypted archives are not
   supported and fail as unreadable. */

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

interface Entry {
	method: number;
	compressedSize: number;
	localOffset: number;
}

const inflate = async (data: Uint8Array) => {
	const stream = new Blob([data])
		.stream()
		.pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
};

export class ZipReader {
	private readonly view: DataView;
	readonly entries = new Map<string, Entry>();

	constructor(private readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		/* The end record is in the last 22 + 65535 bytes (comment length). */
		let eocd = -1;
		for (
			let i = bytes.length - 22;
			i >= Math.max(0, bytes.length - 65557);
			i--
		) {
			if (this.view.getUint32(i, true) === EOCD) {
				eocd = i;
				break;
			}
		}
		if (eocd < 0) throw new ExtractError("unreadable");
		const count = this.view.getUint16(eocd + 10, true);
		let at = this.view.getUint32(eocd + 16, true);
		const decoder = new TextDecoder();
		for (let n = 0; n < count; n++) {
			if (at + 46 > bytes.length || this.view.getUint32(at, true) !== CENTRAL)
				throw new ExtractError("unreadable");
			const flags = this.view.getUint16(at + 8, true);
			if (flags & 0x1) throw new ExtractError("unreadable");
			const nameLength = this.view.getUint16(at + 28, true);
			const extraLength = this.view.getUint16(at + 30, true);
			const commentLength = this.view.getUint16(at + 32, true);
			const name = decoder.decode(
				bytes.subarray(at + 46, at + 46 + nameLength),
			);
			this.entries.set(name, {
				method: this.view.getUint16(at + 10, true),
				compressedSize: this.view.getUint32(at + 20, true),
				localOffset: this.view.getUint32(at + 42, true),
			});
			at += 46 + nameLength + extraLength + commentLength;
		}
	}

	names = () => [...this.entries.keys()];

	read = async (name: string): Promise<Uint8Array | null> => {
		const entry = this.entries.get(name);
		if (!entry) return null;
		const at = entry.localOffset;
		if (this.view.getUint32(at, true) !== LOCAL)
			throw new ExtractError("unreadable");
		const start =
			at +
			30 +
			this.view.getUint16(at + 26, true) +
			this.view.getUint16(at + 28, true);
		const data = this.bytes.subarray(start, start + entry.compressedSize);
		if (entry.method === 0) return data;
		if (entry.method === 8) {
			try {
				return await inflate(data);
			} catch {
				throw new ExtractError("unreadable");
			}
		}
		throw new ExtractError("unreadable");
	};

	readText = async (name: string) => {
		const data = await this.read(name);
		return data ? new TextDecoder().decode(data) : null;
	};
}
