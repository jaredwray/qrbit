import { Buffer } from "node:buffer";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

export type FetchLogoOptions = {
	/**
	 * The time limit in milliseconds for the page download, and again for
	 * all icon downloads together. A download includes its DNS lookups and
	 * redirects.
	 * @type {number}
	 * @default 5000
	 */
	timeout?: number;
	/**
	 * The largest response body to accept, in bytes. A larger response is
	 * ignored.
	 * @type {number}
	 * @default 5242880
	 */
	maxBytes?: number;
	/**
	 * Return true to allow a request to an IP address. qrbit calls this
	 * function for each request, redirect, icon link and fallback, with each
	 * address that the host name resolves to, and connects only to an
	 * allowed address. The default allows only public addresses, so a page
	 * cannot make your server request a private network, a loopback address
	 * or a cloud metadata service.
	 * @type {(address: string, url: URL) => boolean}
	 */
	allowAddress?: (address: string, url: URL) => boolean;
};

type Download = { url: URL; body: Buffer };

// Only the start of an HTML page is searched for icon links.
const htmlSearchLimit = 1024 * 1024;

// The largest number of redirects that one download follows.
const redirectLimit = 5;

// The most icon links of one page that fetchLogo tries, so that a page with
// many links cannot keep the caller busy for a long time.
const iconLimit = 8;

// Addresses that are not on the public internet: private, loopback,
// link-local (cloud metadata), shared, documentation, benchmark, relay,
// multicast and reserved ranges. BlockList also applies the IPv4 ranges to
// IPv4-mapped IPv6 addresses. NAT64 (64:ff9b::/96) and 6to4 (2002::/16)
// addresses contain an IPv4 address, so the same ranges in these forms are
// blocked too.
const blockedRanges = new net.BlockList();
const hexWord = (high: number, low: number) =>
	((high << 8) | low).toString(16);
for (const [network, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const) {
	blockedRanges.addSubnet(network, prefix, "ipv4");
	const [a, b, c, d] = network.split(".").map(Number);
	const words = `${hexWord(a, b)}:${hexWord(c, d)}`;
	blockedRanges.addSubnet(`64:ff9b::${words}`, 96 + prefix, "ipv6");
	blockedRanges.addSubnet(`2002:${words}::`, 16 + prefix, "ipv6");
}
for (const [network, prefix] of [
	["::", 127],
	["64:ff9b:1::", 48],
	["100::", 64],
	["2001::", 32],
	["2001:db8::", 32],
	["fc00::", 7],
	["fe80::", 10],
	["ff00::", 8],
] as const) {
	blockedRanges.addSubnet(network, prefix, "ipv6");
}

/** True if the address is on the public internet. */
function isPublicAddress(address: string): boolean {
	return !blockedRanges.check(address, net.isIPv4(address) ? "ipv4" : "ipv6");
}

/** A request to an address that `allowAddress` does not allow. */
class BlockedAddressError extends Error {
	constructor(url: URL, address: string) {
		super(
			`The address ${address} of ${url.href} is not allowed. qrbit requests only public addresses. Use the allowAddress option to allow other addresses`,
		);
	}
}

const namedReferences: Record<string, string> = {
	amp: "&",
	apos: "'",
	gt: ">",
	lt: "<",
	quot: '"',
};

/**
 * Decode the HTML character references that can occur in a URL attribute.
 * The digit limits keep each numeric reference in the Unicode range.
 */
function decodeReferences(value: string): string {
	return value.replace(
		/&(?:#x([\da-f]{1,4})|#(\d{1,5})|(amp|apos|gt|lt|quot));/gi,
		(_, hex?: string, decimal?: string, name?: string) => {
			if (hex) {
				return String.fromCodePoint(Number.parseInt(hex, 16));
			}
			if (decimal) {
				return String.fromCodePoint(Number(decimal));
			}
			return namedReferences[(name as string).toLowerCase()];
		},
	);
}

function isSpace(char: string | undefined): boolean {
	return char !== undefined && /\s/.test(char);
}

function skipSpace(text: string, index: number): number {
	let next = index;
	while (isSpace(text[next])) {
		next += 1;
	}
	return next;
}

function hasPrefix(text: string, index: number, prefix: string): boolean {
	return text.slice(index, index + prefix.length).toLowerCase() === prefix;
}

/**
 * Return true when the text starts with an SVG document. Each marker ends at
 * its own closer, so a long comment cannot make the check slow.
 */
function isSvgDocument(text: string): boolean {
	let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
	index = skipSpace(text, index);
	if (hasPrefix(text, index, "<?xml")) {
		const end = text.indexOf("?>", index + 5);
		if (end === -1) {
			return false;
		}
		index = skipSpace(text, end + 2);
	}
	while (hasPrefix(text, index, "<!--")) {
		const end = text.indexOf("-->", index + 4);
		if (end === -1) {
			return false;
		}
		index = skipSpace(text, end + 3);
	}
	if (hasPrefix(text, index, "<!doctype svg")) {
		const end = text.indexOf(">", index + 13);
		if (end === -1) {
			return false;
		}
		index = skipSpace(text, end + 1);
	}
	if (!hasPrefix(text, index, "<svg")) {
		return false;
	}
	const next = text[index + 4];
	return next === ">" || isSpace(next);
}

/**
 * Examine the first bytes of a body and return true if it is a PNG, JPEG,
 * GIF, WebP, ICO or SVG image.
 */
function isImage(body: Buffer): boolean {
	const hex = body.subarray(0, 4).toString("hex");
	return (
		hex === "89504e47" ||
		hex.startsWith("ffd8ff") ||
		hex === "47494638" ||
		hex === "00000100" ||
		(hex === "52494646" && body.subarray(8, 12).toString("latin1") === "WEBP") ||
		isSvgDocument(body.subarray(0, 1024).toString("utf8"))
	);
}

/**
 * Find the icon links of an HTML page. The best icon comes first: SVG icons
 * and icons with `sizes="any"`, then the largest icon by `sizes`. An
 * `apple-touch-icon` without `sizes` counts as 180 pixels, and other icons
 * without `sizes` count as 16 pixels.
 */
function isNameChar(char: string): boolean {
	return char === "-" || char === "_" || /[A-Za-z0-9]/.test(char);
}

function isDigit(char: string | undefined): boolean {
	return char !== undefined && char >= "0" && char <= "9";
}

function isUnquotedEnd(char: string): boolean {
	return isSpace(char) || char === '"' || char === "'" || char === ">";
}

/** Read the attributes of one tag. A quote ends at the next same quote. */
function readAttributes(tag: string): Map<string, string> {
	const attributes = new Map<string, string>();
	// The caller passes a tag that starts with "<link".
	let index = 5;
	while (index < tag.length && tag[index] !== ">") {
		while (isSpace(tag[index])) {
			index += 1;
		}
		if (tag[index] === ">") {
			break;
		}
		const nameStart = index;
		while (index < tag.length && isNameChar(tag[index])) {
			index += 1;
		}
		if (index === nameStart) {
			index += 1;
			continue;
		}
		const name = tag.slice(nameStart, index).toLowerCase();
		const afterName = index;
		while (isSpace(tag[index])) {
			index += 1;
		}
		if (tag[index] !== "=") {
			if (index === afterName) {
				index += 1;
			}
			continue;
		}
		index += 1;
		while (isSpace(tag[index])) {
			index += 1;
		}
		let value = "";
		const quote = tag[index];
		if (quote === '"' || quote === "'") {
			const end = tag.indexOf(quote, index + 1);
			if (end === -1) {
				break;
			}
			value = tag.slice(index + 1, end);
			index = end + 1;
		} else {
			const valueStart = index;
			while (index < tag.length && !isUnquotedEnd(tag[index])) {
				index += 1;
			}
			// An empty value does not replace an earlier value.
			if (index === valueStart) {
				continue;
			}
			value = tag.slice(valueStart, index);
		}
		attributes.set(name, decodeReferences(value));
	}
	return attributes;
}

/** Return the largest `NxN` width in a sizes attribute. */
function largestSize(sizes: string): number {
	let largest = 0;
	let index = 0;
	while (index < sizes.length) {
		while (index < sizes.length && !isDigit(sizes[index])) {
			index += 1;
		}
		if (index >= sizes.length) {
			break;
		}
		let value = 0;
		while (isDigit(sizes[index])) {
			value = value * 10 + sizes.charCodeAt(index) - 48;
			index += 1;
		}
		if (sizes[index] !== "x" || !isDigit(sizes[index + 1])) {
			continue;
		}
		index += 1;
		while (isDigit(sizes[index])) {
			index += 1;
		}
		if (value > largest) {
			largest = value;
		}
	}
	return largest;
}

/**
 * Return true when the tag name is "link" in ASCII. Do not map the whole
 * page to lower case. That map can change the length and move the index.
 */
function isAsciiLink(html: string, index: number): boolean {
	const link = "link";
	for (let offset = 0; offset < link.length; offset++) {
		let code = html.charCodeAt(index + 1 + offset);
		if (code >= 65 && code <= 90) {
			code += 32;
		}
		if (code !== link.charCodeAt(offset)) {
			return false;
		}
	}
	return true;
}

function findIcons(html: string, base: URL): URL[] {
	const icons: Array<{ url: URL; score: number }> = [];
	let from = 0;

	while (from < html.length) {
		const start = html.indexOf("<", from);
		if (start === -1) {
			break;
		}
		if (!isAsciiLink(html, start)) {
			from = start + 1;
			continue;
		}
		const boundary = html[start + 5];
		if (boundary !== undefined && /[\w]/.test(boundary)) {
			from = start + 5;
			continue;
		}
		const end = html.indexOf(">", start + 5);
		if (end === -1) {
			break;
		}
		const attributes = readAttributes(html.slice(start, end + 1));
		from = end + 1;

		const rel = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);
		const href = attributes.get("href");
		const touch = rel.includes("apple-touch-icon");
		if (!href || !(touch || rel.includes("icon"))) {
			continue;
		}

		let url: URL;
		try {
			url = new URL(href, base);
		} catch {
			continue;
		}

		const sizes = (attributes.get("sizes") ?? "").toLowerCase();
		const isSvg =
			(attributes.get("type") ?? "").includes("svg") ||
			url.pathname.endsWith(".svg");
		const largest = largestSize(sizes);

		let score = largest || (touch ? 180 : 16);
		if (isSvg || sizes.split(/\s+/).includes("any")) {
			score = Number.POSITIVE_INFINITY;
		}

		icons.push({ url, score });
	}

	// Array.prototype.sort is stable, so equal scores keep the page order.
	return icons.sort((a, b) => b.score - a.score).map((icon) => icon.url);
}

/**
 * Send one GET request. The host name is resolved first, and each of its
 * addresses must be allowed. The request then goes to the first allowed
 * address, so a second DNS answer cannot change the destination.
 */
async function get(
	url: URL,
	signal: AbortSignal,
	allowAddress: (address: string, url: URL) => boolean,
): Promise<http.IncomingMessage> {
	const hostname = url.hostname.replace(/^\[|\]$/g, "");
	// The time limit also stops a DNS lookup that does not answer.
	signal.throwIfAborted();
	const addresses = await new Promise<dns.LookupAddress[]>(
		(resolve, reject) => {
			const onAbort = () => {
				reject(signal.reason);
			};
			signal.addEventListener("abort", onAbort, { once: true });
			dns.promises.lookup(hostname, { all: true }).then(
				(value) => {
					signal.removeEventListener("abort", onAbort);
					resolve(value);
				},
				(error: unknown) => {
					signal.removeEventListener("abort", onAbort);
					reject(error);
				},
			);
		},
	);
	for (const { address } of addresses) {
		if (!allowAddress(address, url)) {
			throw new BlockedAddressError(url, address);
		}
	}
	// IPv4 first, because many servers have no IPv6 route.
	const { address } =
		addresses.find(({ family }) => family === 4) ?? addresses[0];

	const client = url.protocol === "https:" ? https : http;
	return new Promise((resolve, reject) => {
		client
			.get(
				{
					host: address,
					port: url.port,
					path: `${url.pathname}${url.search}`,
					servername: net.isIP(hostname) ? undefined : hostname,
					headers: { host: url.host, "user-agent": "qrbit" },
					signal,
				},
				resolve,
			)
			.on("error", reject);
	});
}

/** Stop a response body. Do not keep the socket open. */
function discard(response: http.IncomingMessage): void {
	response.on("error", () => undefined);
	response.destroy(new Error("The response body is discarded"));
}

/**
 * Run a download and abort it when the time limit ends or the work returns.
 */
function runWithTimeout<T>(
	timeout: number,
	run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort();
	}, timeout);
	return run(controller.signal).finally(() => {
		clearTimeout(timer);
		controller.abort();
	});
}

/**
 * Download a URL, and follow up to `redirectLimit` redirects. Returns
 * undefined if a request fails, the status is not 2xx, a redirect goes to a
 * URL that is not http or https, the time limit expires, or the body is
 * larger than `maxBytes`. Throws `BlockedAddressError` if `allowAddress`
 * does not allow an address of the URL or of a redirect.
 */
async function download(
	url: URL,
	signal: AbortSignal,
	maxBytes: number,
	allowAddress: (address: string, url: URL) => boolean,
): Promise<Download | undefined> {
	let current = url;
	try {
		for (let redirects = 0; redirects <= redirectLimit; redirects++) {
			if (current.protocol !== "http:" && current.protocol !== "https:") {
				return undefined;
			}

			const response = await get(current, signal, allowAddress);
			const status = response.statusCode as number;
			const location = response.headers.location;
			if (status >= 300 && status < 400 && location) {
				discard(response);
				current = new URL(location, current);
				continue;
			}
			if (status < 200 || status >= 300) {
				discard(response);
				return undefined;
			}

			const chunks: Buffer[] = [];
			let total = 0;
			for await (const chunk of response as AsyncIterable<Buffer>) {
				total += chunk.length;
				if (total > maxBytes) {
					response.destroy();
					return undefined;
				}
				chunks.push(chunk);
			}
			return { url: current, body: Buffer.concat(chunks) };
		}
		return undefined;
	} catch (error) {
		if (error instanceof BlockedAddressError) {
			throw error;
		}
		return undefined;
	}
}

/** The URLs without repeats, in their first order. */
function distinct(urls: URL[]): URL[] {
	return [...new Map(urls.map((url) => [url.href, url])).values()];
}

/**
 * Get the logo of a website, or the image at a URL.
 *
 * 1. Download the URL. If the body is an image, return it.
 * 2. Otherwise, read the icon links of the page (see `findIcons`), and
 *    keep the best `iconLimit` distinct http and https links.
 * 3. Then try `/apple-touch-icon.png` and `/favicon.ico` at the site root.
 * 4. Return the first of these that is an image.
 *
 * Only `http:` and `https:` URLs are accepted. The function does not use a
 * third-party favicon service. Each request, redirect, icon link and
 * fallback goes only to addresses that `allowAddress` allows (by default,
 * public addresses). An icon link or a fallback to a blocked address is
 * skipped.
 * @param url - The website or image URL
 * @param options - Time and size limits, and the address rule
 * @returns {Promise<Buffer>} The image bytes
 * @throws {Error} If the URL is not http or https, if the page or one of
 * its redirects goes to a blocked address, or if no image is found
 */
export async function fetchLogo(
	url: string | URL,
	options: FetchLogoOptions = {},
): Promise<Buffer> {
	const target = new URL(url);
	if (target.protocol !== "http:" && target.protocol !== "https:") {
		throw new Error(`Only http and https URLs are supported: ${target.href}`);
	}

	const timeout = options.timeout ?? 5000;
	if (!Number.isInteger(timeout) || timeout < 0 || timeout > 4294967295) {
		throw new RangeError(
			"The timeout must be an integer from 0 to 4294967295.",
		);
	}
	const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
	const allowAddress = options.allowAddress ?? isPublicAddress;

	const page = await runWithTimeout(timeout, (signal) =>
		download(target, signal, maxBytes, allowAddress),
	);
	if (page && isImage(page.body)) {
		return page.body;
	}

	// After a redirect, the site at the final address gives the icons.
	const site = page?.url ?? target;
	const icons = page
		? findIcons(page.body.toString("utf8", 0, htmlSearchLimit), site).filter(
				(icon) => icon.protocol === "http:" || icon.protocol === "https:",
			)
		: [];
	// The best distinct icon links, then the fallbacks that are not in the
	// list yet.
	const candidates = distinct([
		...distinct(icons).slice(0, iconLimit),
		new URL("/apple-touch-icon.png", site),
		new URL("/favicon.ico", site),
	]);

	// All icon downloads share one time limit. The loop stops when this
	// signal aborts, so the next icon does not start.
	const icon = await runWithTimeout(timeout, async (signal) => {
		for (const candidate of candidates) {
			if (signal.aborted) {
				break;
			}
			const downloaded = await download(
				candidate,
				signal,
				maxBytes,
				allowAddress,
			).catch(() => undefined);
			if (downloaded && isImage(downloaded.body)) {
				return downloaded.body;
			}
		}
		return undefined;
	});
	if (icon) {
		return icon;
	}

	throw new Error(`No logo found for ${target.href}`);
}
