export type SharePayload = {
    readonly v?: number;
    readonly source: string;
    readonly entry?: string;
    readonly files?: Readonly<Record<string, string>>;
    readonly stdin?: string;
    readonly args?: readonly string[];
    readonly title?: string;
    readonly mode?: string;
};

export function toBase64Url(bytes: Uint8Array): string;
export function fromBase64Url(text: string): Uint8Array;
export function encodeShareRaw(input: SharePayload): string;
export function encodeSharePayload(input: SharePayload): Promise<string>;
export function decodeSharePayload(token: string): Promise<Required<Pick<SharePayload, "v" | "source">> & SharePayload>;
