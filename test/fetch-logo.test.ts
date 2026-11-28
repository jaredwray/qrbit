import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Cacheable } from "cacheable";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { QrBit } from "../src/qrbit";

type Route = {
	body?: string | Buffer;
	status?: number;
	redirect?: string;
	delay?: number;
	drip?: boolean;
	written?: number;
	closed?: boolean;
};

const png = fs.readFileSync("test/fixtures/test_logo_small.png");

// An ICO file with one PNG image, the usual format of favicon.ico.
const ico = Buffer.concat([
	Buffer.from([0, 0, 1, 0, 1, 0]),
	Buffer.from([0, 0, 0, 0, 1, 0, 32, 0]),
	Buffer.from(Uint32Array.of(png.length, 22).buffer),
	png,
]);

const svg = Buffer.from(
	'<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
);

// Routes are keyed by path, or by host and path for one server only.
let routes: Record<string, Route> = {};
let hits: Record<string, number> = {};
let requests: string[] = [];
let base = "";
let other = "";

const handle: http.RequestListener = (request, response) => {
	const path = new URL(request.url ?? "/", "http://localhost").pathname;
	hits[path] = (hits[path] ?? 0) + 1;
	requests.push(`${request.headers.host}${request.url}`);
	const route = routes[`${request.headers.host}${path}`] ?? routes[path];
	const send = () => {
		if (!route) {
			response.writeHead(404).end("not found");
		} else if (route.drip) {
			const headers = route.redirect ? { location: route.redirect } : undefined;
			response.writeHead(route.status ?? (route.redirect ? 302 : 200), headers);
			const timer = setInterval(() => {
				route.written = (route.written ?? 0) + 8192;
				response.write(Buffer.alloc(8192, 120));
			}, 5);
			response.on("close", () => {
				clearInterval(timer);
				route.closed = true;
			});
		} else if (route.redirect) {
			response.writeHead(302, { location: route.redirect }).end();
		} else {
			response.writeHead(route.status ?? 200).end(route.body);
		}
	};
	if (route?.delay) {
		setTimeout(send, route.delay);
	} else {
		send();
	}
};

const server = http.createServer(handle);
const otherServer = http.createServer(handle);

async function listen(target: http.Server): Promise<string> {
	await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
}

// The test servers listen on a loopback address, which qrbit blocks by
// default.
const allowAll = { allowAddress: () => true };

const html = (head: string) =>
	`<!doctype html><html><head>${head}</head></html>`;

beforeAll(async () => {
	base = await listen(server);
	other = await listen(otherServer);
});

afterAll(() => {
	for (const target of [server, otherServer]) {
		target.closeAllConnections();
		target.close();
	}
});

beforeEach(() => {
	routes = {};
	hits = {};
	requests = [];
});

describe("QrBit.fetchLogo", () => {
	it("returns the image when the URL is an image", async () => {
		routes["/logo.png"] = { body: png };
		expect(await QrBit.fetchLogo(`${base}/logo.png`, allowAll)).toEqual(png);
	});

	it.each([
		["JPEG", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])],
		["GIF", Buffer.from("GIF89a....")],
		["WebP", Buffer.from("RIFF\0\0\0\0WEBPVP8 ")],
		["ICO", ico],
		["SVG", svg],
		["an SVG tag", Buffer.from("<svg></svg>")],
		["an SVG document type", Buffer.from("<!DOCTYPE svg><svg></svg>")],
		[
			"an SVG document with a byte order mark",
			Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), svg]),
		],
		["an SVG document with leading space", Buffer.from("  <svg></svg>")],
	])("recognizes a %s image", async (_, body) => {
		routes["/image"] = { body };
		expect(await QrBit.fetchLogo(new URL(`${base}/image`), allowAll)).toEqual(
			body,
		);
	});

	it.each([
		["a RIFF file that is not WebP", Buffer.from("RIFF\0\0\0\0WAVEfmt ")],
		[
			"an HTML page with an inline SVG",
			Buffer.from(`${html("")}<svg viewBox="0 0 1 1"></svg>`),
		],
		[
			"an SVG declaration that does not close",
			Buffer.from('<?xml version="1.0" <svg>'),
		],
		["an SVG document type that does not close", Buffer.from("<!doctype svg")],
		["an SVG name with no tag end", Buffer.from("<svg")],
		["an SVG comment that does not close", Buffer.from("<!-- <svg></svg>")],
	])("does not accept %s as an image", async (_, body) => {
		routes["/"] = { body };
		await expect(QrBit.fetchLogo(`${base}/`, allowAll)).rejects.toThrow(
			`No logo found for ${base}/`,
		);
	});

	it("selects the largest icon from the page", async () => {
		routes["/"] = {
			body: html(`
				<link rel="stylesheet" href="/style.css">
				<link href="/norel.png" sizes="999x999">
				<link rel="icon">
				<link rel=icon href=/tiny.png>
				<linkedin rel="icon" sizes="999x999" href="/nope.png">
				<link rel="icon" href="oops>
				<link rel='apple-touch-icon' href='/touch.png' >
				<LINK @ crossorigin rel="icon" href = "/big.png"norel sizes = "64 32x 512x512 16x16" href= >
				<link
			`),
		};
		for (const path of [
			"/tiny.png",
			"/touch.png",
			"/big.png",
			"/style.css",
			"/norel.png",
		]) {
			routes[path] = { body: png };
		}
		await QrBit.fetchLogo(base, allowAll);
		expect(hits["/big.png"]).toBe(1);
		expect(hits["/touch.png"]).toBeUndefined();
		expect(hits["/style.css"]).toBeUndefined();
		expect(hits["/norel.png"]).toBeUndefined();
		expect(hits["/nope.png"]).toBeUndefined();
	});

	it("selects an apple-touch-icon before a small icon", async () => {
		routes["/"] = {
			body: html(`
				<link rel="icon" href="/tiny.png">
				<link rel="apple-touch-icon" href="/touch.png">
			`),
		};
		routes["/tiny.png"] = { body: png };
		routes["/touch.png"] = { body: png };
		await QrBit.fetchLogo(base, allowAll);
		expect(hits["/touch.png"]).toBe(1);
		expect(hits["/tiny.png"]).toBeUndefined();
	});

	it.each([
		["an SVG type", '<link rel="icon" type="image/svg+xml" href="/vector">'],
		["an .svg file name", '<link rel="icon" href="/vector.svg">'],
		["sizes any", '<link rel="icon" sizes="any" href="/vector">'],
	])("selects an icon with %s first", async (_, link) => {
		routes["/"] = {
			body: html(`<link rel="icon" sizes="512x512" href="/big.png">${link}`),
		};
		routes["/big.png"] = { body: png };
		routes["/vector"] = { body: svg };
		routes["/vector.svg"] = { body: svg };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(svg);
		expect(hits["/big.png"]).toBeUndefined();
	});

	it("skips icons that fail and icon links that are not valid URLs", async () => {
		routes["/"] = {
			body: html(`
				<link rel="icon" sizes="512x512" href="http://[bad">
				<link rel="icon" sizes="256x256" href="/missing.png">
				<link rel="icon" sizes="128x128" href="/page.html">
				<link rel="icon" sizes="96x96" href="/moved.png">
				<link rel="icon" sizes="64x64" href="/good.png">
			`),
		};
		routes["/page.html"] = { body: html("") };
		// A redirect status without a location is a failed request.
		routes["/moved.png"] = { status: 302 };
		routes["/good.png"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);
		expect(hits["/missing.png"]).toBe(1);
		expect(hits["/page.html"]).toBe(1);
		expect(hits["/moved.png"]).toBe(1);
	});

	it("resolves relative icon links against the address after redirects", async () => {
		routes["/"] = { redirect: "/home/" };
		routes["/home/"] = { body: html('<link rel="icon" href="icon.png">') };
		routes["/home/icon.png"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);
	});

	it("decodes character references in icon links", async () => {
		routes["/"] = {
			body: html(`
				<link rel="icon" sizes="64x64" href="/named?a=1&amp;b=2">
				<link rel="icon" sizes="48x48" href="/decimal?c=3&#38;d=4">
				<link rel="icon" sizes="32x32" href="/hex?e=5&#x26;f=6">
			`),
		};
		routes["/hex"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);
		const host = new URL(base).host;
		expect(requests).toEqual([
			`${host}/`,
			`${host}/named?a=1&b=2`,
			`${host}/decimal?c=3&d=4`,
			`${host}/hex?e=5&f=6`,
		]);
	});

	it("uses the site after a redirect to another host for the fallback icons", async () => {
		const otherHost = new URL(other).host;
		routes["/"] = { redirect: `${other}/` };
		routes[`${otherHost}/`] = { body: html("") };
		routes[`${otherHost}/favicon.ico`] = { body: ico };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(ico);
		expect(requests).toContain(`${otherHost}/favicon.ico`);
	});

	it("falls back to /apple-touch-icon.png and then /favicon.ico", async () => {
		routes["/"] = { body: `${html("")}<lin` };
		routes["/apple-touch-icon.png"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);

		delete routes["/apple-touch-icon.png"];
		routes["/favicon.ico"] = { body: ico };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(ico);
	});

	it("ignores a response that is larger than maxBytes", async () => {
		routes["/"] = { body: html("") };
		routes["/apple-touch-icon.png"] = {
			body: Buffer.concat([png, Buffer.alloc(4096)]),
		};
		routes["/favicon.ico"] = { body: ico };
		expect(
			await QrBit.fetchLogo(base, { ...allowAll, maxBytes: ico.length }),
		).toEqual(ico);
	});

	it("closes a redirect body and does not keep reading it", async () => {
		const drip: Route = { redirect: "/logo.png", drip: true };
		routes["/"] = drip;
		routes["/logo.png"] = { body: png, delay: 1000 };
		const pending = QrBit.fetchLogo(base, {
			...allowAll,
			maxBytes: png.length,
		});
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(drip.closed).toBe(true);
		const written = drip.written ?? 0;
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(drip.written).toBe(written);
		expect(await pending).toEqual(png);
	});

	it("closes an error body and does not keep reading it", async () => {
		const drip: Route = { status: 404, drip: true };
		routes["/"] = { body: html("") };
		routes["/apple-touch-icon.png"] = drip;
		routes["/favicon.ico"] = { body: ico, delay: 1000 };
		const pending = QrBit.fetchLogo(base, allowAll);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(drip.closed).toBe(true);
		const written = drip.written ?? 0;
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(drip.written).toBe(written);
		expect(await pending).toEqual(ico);
	});

	it("rejects a long run of empty comments quickly", async () => {
		routes["/"] = { body: Buffer.from("<!---->".repeat(28)) };
		routes["/favicon.ico"] = { body: ico };
		const start = performance.now();
		expect(await QrBit.fetchLogo(base, { ...allowAll, timeout: 50 })).toEqual(
			ico,
		);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it("reads a long icon tag quickly", async () => {
		routes["/"] = { body: "<link ".repeat(20_000) };
		routes["/favicon.ico"] = { body: ico };
		const start = performance.now();
		expect(await QrBit.fetchLogo(base, { ...allowAll, timeout: 50 })).toEqual(
			ico,
		);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it("reads a long sizes value quickly", async () => {
		routes["/"] = {
			body: html(
				`<link rel="icon" href="/logo.png" sizes="${"1".repeat(80_000)}">`,
			),
		};
		routes["/logo.png"] = { body: png };
		const start = performance.now();
		expect(await QrBit.fetchLogo(base, { ...allowAll, timeout: 50 })).toEqual(
			png,
		);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it("reads a long attribute list quickly", async () => {
		routes["/"] = {
			body: html(`<link rel="icon" href="/logo.png" ${"a".repeat(80_000)}>`),
		};
		routes["/logo.png"] = { body: png };
		const start = performance.now();
		expect(await QrBit.fetchLogo(base, { ...allowAll, timeout: 50 })).toEqual(
			png,
		);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it("ignores a response that takes longer than the timeout", async () => {
		routes["/"] = { body: png, delay: 500 };
		routes["/favicon.ico"] = { body: ico };
		expect(await QrBit.fetchLogo(base, { ...allowAll, timeout: 50 })).toEqual(
			ico,
		);
	});

	it("rejects when no image is found", async () => {
		await expect(
			QrBit.fetchLogo(`${base}/nothing/here`, allowAll),
		).rejects.toThrow(`No logo found for ${base}/nothing/here`);
		expect(hits["/apple-touch-icon.png"]).toBe(1);
		expect(hits["/favicon.ico"]).toBe(1);
	});

	it("reads an icon after a character that grows in lower case", async () => {
		routes["/"] = {
			body: html(
				'<title>\u0130stanbul</title><link rel="icon" href="/brand.png">',
			),
		};
		routes["/brand.png"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);
		expect(hits["/favicon.ico"]).toBeUndefined();
	});

	it("reads an icon when a slash follows the tag name", async () => {
		routes["/"] = { body: html('<link/rel="icon" href="/slash.png">') };
		routes["/slash.png"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);
		expect(hits["/favicon.ico"]).toBeUndefined();
	});

	it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, 4294967296])(
		"rejects a timeout of %s",
		async (timeout) => {
			await expect(
				QrBit.fetchLogo(base, { ...allowAll, timeout }),
			).rejects.toThrow(RangeError);
		},
	);

	it("returns no logo when the name does not resolve", async () => {
		const target = "http://qrbit-missing.invalid/logo.png";
		await expect(QrBit.fetchLogo(target, allowAll)).rejects.toThrow(
			`No logo found for ${target}`,
		);
	});

	it("stops a name lookup that does not answer", async () => {
		const lookup = vi
			.spyOn(dns.promises, "lookup")
			.mockImplementation(
				() => new Promise<dns.LookupAddress[]>(() => undefined),
			);
		const target = "http://slow.example/logo.png";
		const start = performance.now();
		try {
			await expect(
				QrBit.fetchLogo(target, { ...allowAll, timeout: 30 }),
			).rejects.toThrow(`No logo found for ${target}`);
			expect(performance.now() - start).toBeLessThan(500);
		} finally {
			lookup.mockRestore();
		}
	});

	it("rejects URLs that are not http or https", async () => {
		await expect(QrBit.fetchLogo("file:///etc/passwd")).rejects.toThrow(
			"Only http and https URLs are supported: file:///etc/passwd",
		);
	});

	it("stops after 5 redirects", async () => {
		routes["/loop"] = { redirect: "/loop" };
		routes["/favicon.ico"] = { body: ico };
		expect(await QrBit.fetchLogo(`${base}/loop`, allowAll)).toEqual(ico);
		expect(hits["/loop"]).toBe(6);
	});

	it("tries at most 8 icon links of a page", async () => {
		// Ten icon links that fail, best first. Only the best 8 are tried.
		const links = Array.from(
			{ length: 10 },
			(_, i) =>
				`<link rel="icon" sizes="${100 - i}x${100 - i}" href="/icon${i}.png">`,
		);
		routes["/"] = { body: html(links.join("")) };
		routes["/favicon.ico"] = { body: ico };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(ico);
		expect(hits["/icon7.png"]).toBe(1);
		expect(hits["/icon8.png"]).toBeUndefined();
		expect(hits["/icon9.png"]).toBeUndefined();
	});

	it("counts each icon link once for the icon limit", async () => {
		// Eight copies of a link that fails, and links that are not http or
		// https, do not hide the good link.
		const broken = '<link rel="icon" sizes="64x64" href="/broken.png">';
		const dataLink = '<link rel="icon" sizes="96x96" href="data:,x">';
		routes["/"] = {
			body: html(
				`${dataLink.repeat(8)}${broken.repeat(8)}<link rel="icon" sizes="32x32" href="/good.png">`,
			),
		};
		routes["/good.png"] = { body: png };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(png);
		expect(hits["/broken.png"]).toBe(1);
	});

	it("gives all icon downloads one time limit", async () => {
		// The slow icon uses up the time limit, so the fast icon and the
		// fallbacks are not tried.
		routes["/"] = {
			body: html(`
				<link rel="icon" sizes="64x64" href="/slow.png">
				<link rel="icon" sizes="32x32" href="/fast.png">
			`),
		};
		routes["/slow.png"] = { body: png, delay: 500 };
		routes["/fast.png"] = { body: png };
		await expect(
			QrBit.fetchLogo(base, { ...allowAll, timeout: 200 }),
		).rejects.toThrow(`No logo found for ${base}/`);
		expect(hits["/fast.png"]).toBeUndefined();
		expect(hits["/favicon.ico"]).toBeUndefined();
	});

	it("ignores a redirect to a URL that is not http or https", async () => {
		routes["/"] = { redirect: "file:///etc/passwd" };
		routes["/favicon.ico"] = { body: ico };
		expect(await QrBit.fetchLogo(base, allowAll)).toEqual(ico);
	});
});

describe("QrBit.fetchLogo address rule", () => {
	it.each([
		["a loopback address", () => `${base}/logo.png`, "127.0.0.1"],
		["an IPv6 loopback address", () => "http://[::1]:9/logo.png", "::1"],
		[
			"a cloud metadata address",
			() => "http://169.254.169.254/latest/meta-data/",
			"169.254.169.254",
		],
		["a private address", () => "http://10.0.0.1/", "10.0.0.1"],
		["a documentation address", () => "http://192.0.2.1/", "192.0.2.1"],
		[
			"an IPv6 documentation address",
			() => "http://[2001:db8::1]/",
			"2001:db8::1",
		],
		[
			"a private address in NAT64 form",
			() => "http://[64:ff9b::a00:1]/",
			"64:ff9b::a00:1",
		],
		[
			"a loopback address in 6to4 form",
			() => "http://[2002:7f00:1::]/",
			"2002:7f00:1::",
		],
	])("blocks %s by default", async (_, url, address) => {
		routes["/logo.png"] = { body: png };
		await expect(QrBit.fetchLogo(url())).rejects.toThrow(
			`The address ${address} of ${new URL(url()).href} is not allowed.`,
		);
		expect(requests).toEqual([]);
	});

	// Allow the first test server only, as an allowlist of one site.
	const firstServerOnly = {
		allowAddress: (_: string, url: URL) => url.origin === base,
	};

	it("checks each redirect of the page", async () => {
		routes["/"] = { redirect: `${other}/logo.png` };
		routes["/logo.png"] = { body: png };
		await expect(QrBit.fetchLogo(base, firstServerOnly)).rejects.toThrow(
			`of ${other}/logo.png is not allowed.`,
		);
		expect(requests).toEqual([`${new URL(base).host}/`]);
	});

	it("skips an icon link to an address that is not allowed", async () => {
		routes["/"] = {
			body: html(`<link rel="icon" sizes="512x512" href="${other}/big.png">`),
		};
		routes["/big.png"] = { body: png };
		routes["/favicon.ico"] = { body: ico };
		expect(await QrBit.fetchLogo(base, firstServerOnly)).toEqual(ico);
		expect(requests).not.toContain(`${new URL(other).host}/big.png`);
	});
});

describe("QArt codes with a URL image", () => {
	it("downloads one image when URLs differ only by a fragment", async () => {
		routes["/logo.png"] = { body: png };
		const cache = new Cacheable();
		const first = new QrBit({
			text: "fragment",
			cache,
			qart: {
				image: new URL(`${base}/logo.png#one`),
				fetchOptions: allowAll,
			},
		});
		const second = new QrBit({
			text: "fragment-two",
			cache,
			qart: {
				image: new URL(`${base}/logo.png#two`),
				fetchOptions: allowAll,
			},
		});
		await first.toSvg();
		await second.toSvg();
		expect(hits["/logo.png"]).toBe(1);
	});

	it("draws the fetched logo and keeps it in the cache", async () => {
		routes["/"] = { body: html('<link rel="icon" href="/logo.svg">') };
		routes["/logo.svg"] = { body: svg };
		const cache = new Cacheable();
		const image = new URL(`${base}/`);

		const first = new QrBit({
			text: "first",
			cache,
			qart: { image, fetchOptions: allowAll },
		});
		const second = new QrBit({
			text: "second",
			cache,
			qart: { image, fetchOptions: allowAll },
		});
		for (const qr of [first, second]) {
			const result = await QrBit.decodeDetailed(await qr.toPng());
			expect(result.data).toBe(qr.text);
		}
		expect(hits["/logo.svg"]).toBe(1);
	});

	it("draws a favicon.ico logo", async () => {
		routes["/"] = { body: html("") };
		routes["/favicon.ico"] = { body: ico };
		const errors: string[] = [];
		const qr = new QrBit({
			text: "favicon",
			qart: { image: new URL(`${base}/`), fetchOptions: allowAll },
		});
		qr.on("error", (message: string) => errors.push(message));
		const result = await QrBit.decodeDetailed(await qr.toPng());
		expect(result.data).toBe("favicon");
		expect(errors).toEqual([]);
	});

	it("fetches the logo again when the cache is off", async () => {
		routes["/logo.png"] = { body: png };
		const qr = new QrBit({
			text: "no cache",
			cache: false,
			qart: { image: new URL(`${base}/logo.png`), fetchOptions: allowAll },
		});
		await qr.toSvg();
		await qr.toSvg();
		expect(hits["/logo.png"]).toBe(2);
	});

	it("renders a standard QR code when the image string is not a valid URL", async () => {
		const errors: string[] = [];
		const qr = new QrBit({
			text: "bad url",
			qart: { image: "http://" },
		});
		qr.on("error", (message: string) => errors.push(message));
		const result = await QrBit.decodeDetailed(await qr.toPng());
		expect(result.data).toBe("bad url");
		expect(errors).toEqual([
			"QArt image could not be loaded: Invalid URL. Proceeding without QArt.",
		]);
	});

	it("renders a standard QR code when no logo is found", async () => {
		const errors: string[] = [];
		const qr = new QrBit({
			text: "no logo",
			qart: { image: new URL(`${base}/`), fetchOptions: allowAll },
		});
		qr.on("error", (message: string) => errors.push(message));
		const result = await QrBit.decodeDetailed(await qr.toPng());
		expect(result.data).toBe("no logo");
		expect(errors).toEqual([
			`QArt image could not be loaded: No logo found for ${base}/. Proceeding without QArt.`,
		]);
	});

	it("fetches the image of a URL string", async () => {
		routes["/logo.png"] = { body: png };
		const errors: string[] = [];
		const qr = new QrBit({
			text: "url string",
			qart: { image: `${base}/logo.png`, fetchOptions: allowAll },
		});
		qr.on("error", (message: string) => errors.push(message));
		const result = await QrBit.decodeDetailed(await qr.toPng());
		expect(result.data).toBe("url string");
		expect(errors).toEqual([]);
		expect(hits["/logo.png"]).toBe(1);
	});

	it("does not use a cached logo that is larger than maxBytes", async () => {
		routes["/logo.png"] = { body: png };
		const cache = new Cacheable();
		const image = new URL(`${base}/logo.png`);
		await new QrBit({
			text: "large",
			cache,
			qart: { image, fetchOptions: allowAll },
		}).toSvg();

		const errors: string[] = [];
		const small = new QrBit({
			text: "small",
			cache,
			qart: { image, fetchOptions: { ...allowAll, maxBytes: png.length - 1 } },
		});
		small.on("error", (message: string) => errors.push(message));
		await small.toSvg();
		expect(errors).toEqual([
			`QArt image could not be loaded: No logo found for ${image.href}. Proceeding without QArt.`,
		]);
		expect(hits["/logo.png"]).toBe(2);
	});

	it("does not use a logo that a different address rule downloaded", async () => {
		// The first code allows the loopback address and puts the logo in the
		// shared cache. The second code has the default rule, so it must not
		// get that logo from the cache.
		routes["/logo.png"] = { body: png };
		const cache = new Cacheable();
		const image = new URL(`${base}/logo.png`);
		const allowed = new QrBit({
			text: "same",
			cache,
			qart: { image, fetchOptions: allowAll },
		});
		await allowed.toSvg();
		expect(hits["/logo.png"]).toBe(1);

		const errors: string[] = [];
		const blocked = new QrBit({ text: "same", cache, qart: { image } });
		blocked.on("error", (message: string) => errors.push(message));
		const svg = await blocked.toSvg();
		expect(svg).toBe(await new QrBit({ text: "same" }).toSvg());
		expect(errors).toEqual([
			`QArt image could not be loaded: The address 127.0.0.1 of ${image.href} is not allowed. qrbit requests only public addresses. Use the allowAddress option to allow other addresses. Proceeding without QArt.`,
		]);
		expect(hits["/logo.png"]).toBe(1);
	});
});
