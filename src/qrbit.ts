import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Cacheable, createKeyv } from "cacheable";
import { Hookified, type HookifiedOptions } from "hookified";
import { type FetchLogoOptions, fetchLogo } from "./fetch-logo.js";
import {
	convertSvgToJpeg as nativeConvertSvgToJpeg,
	convertSvgToPng as nativeConvertSvgToPng,
	convertSvgToWebp as nativeConvertSvgToWebp,
	decode as nativeDecode,
	decodeDetailed as nativeDecodeDetailed,
	generateQartSvg as nativeGenerateQartSvg,
	generateQrCodeSvg as nativeGenerateQrCodeSvg,
	generateQrSvg as nativeGenerateQrSvg,
	generateQrSvgWithBuffer as nativeGenerateQrSvgWithBuffer,
	validateQr as nativeValidateQr,
} from "./native.js";

export type { FetchLogoOptions } from "./fetch-logo.js";

export enum QrBitEvents {
	warn = "warn",
	info = "info",
	error = "error",
}

export type ECLevel =
	| "L"
	| "M"
	| "Q"
	| "H"
	| "Low"
	| "Medium"
	| "Quartile"
	| "High";

const logoFileDoesNotExistMessage = (logo: string) =>
	`Logo file not found: ${logo}. Proceeding without logo.`;

const qartImageErrorMessage = (reason: string) =>
	`QArt image could not be loaded: ${reason}. Proceeding without QArt.`;

const qartIgnoresLogoMessage =
	"The qart option ignores the logo option, because a logo covers data modules.";

const qartLowMatchMessage = (matched: number, target: number) =>
	`The QArt image matched only ${matched} of ${target} modules. Use a higher version or a smaller sizeRatio.`;

// Below this fraction of matched modules, the image is too large or too
// detailed for the QR version.
const qartMatchWarningRatio = 0.9;

// The default cache keeps 128 entries for one hour.
const defaultCacheTtl = "1h";
const defaultCacheSize = 128;

function createDefaultCache(): Cacheable {
	return new Cacheable({
		ttl: defaultCacheTtl,
		primary: createKeyv({
			ttl: defaultCacheTtl,
			lruSize: defaultCacheSize,
		}),
	});
}

/**
 * Return the cache value of an image. A valid URL drops its fragment. A
 * file path, a buffer, and a string that is not a valid URL stay as they are.
 */
function cacheImageValue(image: string | Buffer | URL): string | Buffer {
	if (Buffer.isBuffer(image)) {
		return image;
	}
	if (
		typeof image === "string" &&
		(!/^https?:\/\//i.test(image) || !URL.canParse(image))
	) {
		return image;
	}
	const url = new URL(typeof image === "string" ? image : image.href);
	url.hash = "";
	return url.href;
}

// A cache key for each address rule of a download, so that a logo that one
// rule downloads is never used for a different rule. The default rule has a
// fixed key. Each custom rule function gets a random key in this process.
const addressRuleKeys = new WeakMap<object, string>();

function addressRuleKey(options: FetchLogoOptions | undefined): string {
	const rule = options?.allowAddress;
	if (!rule) {
		return "public";
	}
	let key = addressRuleKeys.get(rule);
	if (!key) {
		key = randomUUID();
		addressRuleKeys.set(rule, key);
	}
	return key;
}

/**
 * The shape of the dark modules of a QArt code.
 * - `"dots"`: each dark module is a round dot with space around it. The
 *   finder and alignment patterns are rings with a round hole and a round
 *   center. A dark area of the image gets a dot texture with some light
 *   modules.
 * - `"rounded"`: dark modules join their horizontal and vertical neighbors
 *   into shapes with round corners.
 * - `"square"`: each dark module is a square.
 */
export type QArtStyle = "dots" | "rounded" | "square";

/**
 * The source of the colors of the dark modules of a QArt code.
 * - `"image"`: each module in the image gets the color of the image there.
 *   The other modules get the most common dark color of the image. qrbit
 *   makes a color darker if it is too near to the background color, and
 *   keeps all colors in a small luminance range, so that decoders read
 *   the modules as dark.
 * - `"foreground"`: all dark modules get `foregroundColor`.
 */
export type QArtColor = "image" | "foreground";

export type QArtOptions = {
	/**
	 * The image to draw with the data modules: a file path, the image bytes,
	 * or a URL. A URL is a `URL` object, or a string that starts with
	 * `http://` or `https://`. Other strings are file paths. For a URL, qrbit
	 * gets the logo of that site, or the image at that URL (see
	 * `QrBit.fetchLogo`). PNG, JPEG, WebP, GIF, ICO and SVG are
	 * supported. The background of the image stays free for the QR data.
	 * @type {string | Buffer | URL}
	 */
	image: string | Buffer | URL;
	/**
	 * The width of the image as a fraction of the QR code width.
	 * @type {number}
	 * @default 0.7
	 */
	sizeRatio?: number;
	/**
	 * The whiteness, from 0 to 1, below which a part of the image becomes a
	 * dark module. The whiteness of a color is the smallest of its red,
	 * green and blue values, so black and strong colors are dark, and white
	 * and light grey are light.
	 * @type {number}
	 * @default 0.5
	 */
	threshold?: number;
	/**
	 * The lowest QR version (1 to 40) to use. A higher version has more
	 * modules, so the image has more detail. If the text needs a higher
	 * version, qrbit uses that version.
	 * @type {number}
	 * @default 14
	 */
	version?: number;
	/**
	 * The error correction level of the QArt code. A lower level gives more
	 * modules to the image. This value replaces `errorCorrection` for
	 * QArt output.
	 * @type {ECLevel}
	 * @default "L"
	 */
	errorCorrection?: ECLevel;
	/**
	 * The shape of the dark modules.
	 * @type {QArtStyle}
	 * @default "dots"
	 */
	style?: QArtStyle;
	/**
	 * The source of the colors of the dark modules. With `"image"`, the
	 * modules get the colors of the image. With `"foreground"`, the modules
	 * get `foregroundColor`.
	 * @type {QArtColor}
	 * @default "image"
	 */
	color?: QArtColor;
	/**
	 * The options of the download when `image` is a URL: the time limit, the
	 * size limit and the address rule (see `QrBit.fetchLogo`). By default,
	 * qrbit requests only public addresses.
	 * @type {FetchLogoOptions}
	 */
	fetchOptions?: FetchLogoOptions;
};

export type QrOptions = {
	/**
	 * The text content to encode in the QR code. It can be text or a url.
	 * @type {string}
	 */
	text: string;
	/**
	 * The size of the QR code in pixels.
	 * @type {number}
	 * @default 200
	 */
	size?: number;
	/**
	 * The margin around the QR code in pixels.
	 * @type {number}
	 */
	margin?: number;
	/**
	 * The logo to embed in the QR code.
	 * @type {string | Buffer}
	 */
	logo?: string | Buffer;
	/**
	 * The logo size ratio relative to QR code size.
	 * @type {number}
	 * @default 0.2
	 */
	logoSizeRatio?: number;
	/**
	 * Background color rendered behind the logo so transparent areas of
	 * the logo don't reveal the underlying QR modules. Pass `false` to
	 * disable the patch and overlay the logo directly on the QR.
	 * @type {string | false}
	 * @default backgroundColor
	 */
	logoBackgroundColor?: string | false;
	/**
	 * Padding around the logo for the backing patch, expressed as a
	 * ratio of the logo size on each side. e.g. 0.1 makes the patch
	 * 1.2x the logo size.
	 * @type {number}
	 * @default 0.1
	 */
	logoPaddingRatio?: number;
	/**
	 * The background color of the QR code.
	 * @type {string}
	 * @default "#FFFFFF"
	 */
	backgroundColor?: string;
	/**
	 * The foreground color of the QR code.
	 * @type {string}
	 * @default "#000000"
	 */
	foregroundColor?: string;
	/**
	 * The error correction level of the QR code.
	 * Accepts initials ("L", "M", "Q", "H") or full names ("Low", "Medium", "Quartile", "High").
	 * @type {ECLevel}
	 * @default "H"
	 */
	errorCorrection?: ECLevel;
	/**
	 * Draw an image with the data modules of the QR code. The QR code stays
	 * valid with no errors, because qrbit selects the unused data bits so
	 * that the modules show the image.
	 * @type {QArtOptions}
	 */
	qart?: QArtOptions;
	/**
	 * Caching is enabled by default. The default cache keeps 128 entries for one hour.
	 * You can disable it by setting this option to false. You can also pass
	 * a custom Cacheable instance.
	 * @type {Cacheable | boolean}
	 * @default true
	 */
	cache?: Cacheable | boolean;
} & HookifiedOptions;

export interface QrResult {
	svg?: string;
	png?: Buffer;
	width: number;
	height: number;
}

export type toOptions = {
	cache?: boolean;
	quality?: number;
};

export type DecodeResult = {
	valid: boolean;
	data?: string;
	format: "qr";
	version?: number;
	ecl?: "L" | "M" | "Q" | "H";
	error?: string;
};

export type ValidateOptions = {
	content?: {
		type?: "url" | "json" | "text" | "any";
		allowedHosts?: string[];
		/**
		 * Protocols for a url check. Include the colon, such as "https:".
		 * The default list is "http:" and "https:".
		 */
		allowedProtocols?: string[];
		startsWith?: string;
		regex?: string;
	};
};

/**
 * QR code generator with logo support and caching capabilities.
 * Supports both file path and buffer-based logos with automatic optimization.
 */
export class QrBit extends Hookified {
	private _text: string;
	private _size: number;
	private _margin: number | undefined;
	private _logo: string | Buffer | undefined;
	private _logoSizeRatio: number;
	private _logoBackgroundColor: string | undefined;
	private _logoPaddingRatio: number;
	private _backgroundColor: string;
	private _foregroundColor: string;
	private _errorCorrection: ECLevel;
	private _qart: QArtOptions | undefined;
	private _cache: Cacheable | undefined;
	private _napi = {
		convertSvgToJpeg: nativeConvertSvgToJpeg,
		convertSvgToPng: nativeConvertSvgToPng,
		convertSvgToWebp: nativeConvertSvgToWebp,
		decode: nativeDecode,
		decodeDetailed: nativeDecodeDetailed,
		generateQartSvg: nativeGenerateQartSvg,
		generateQrCodeSvg: nativeGenerateQrCodeSvg,
		generateQrSvg: nativeGenerateQrSvg,
		generateQrSvgWithBuffer: nativeGenerateQrSvgWithBuffer,
		validateQr: nativeValidateQr,
	};

	/**
	 * Create a new QrBit instance.
	 * @param options - Configuration options for the QR code
	 */
	constructor(options: QrOptions) {
		super();
		this._text = options.text;
		this._size = options.size ?? 200;
		this._margin = options.margin ?? undefined;
		this._logo = options.logo;
		this._logoSizeRatio = options.logoSizeRatio ?? 0.2;
		this._backgroundColor = options.backgroundColor ?? "#FFFFFF";
		this._foregroundColor = options.foregroundColor ?? "#000000";
		this._logoBackgroundColor =
			options.logoBackgroundColor === false
				? undefined
				: (options.logoBackgroundColor ?? this._backgroundColor);
		this._logoPaddingRatio = options.logoPaddingRatio ?? 0.1;
		this._errorCorrection = options.errorCorrection ?? "H";
		this._qart = options.qart;
		if (options.cache !== undefined) {
			// if it is boolean and true then create a new cacheable instance
			if (options.cache === true) {
				this._cache = createDefaultCache();
			} else if (options.cache !== false) {
				// it is a cacheable instance
				this._cache = options.cache as Cacheable;
			}
		} else {
			this._cache = createDefaultCache();
		}
	}

	/**
	 * Get the text content for the QR code.
	 * @returns {string} The text content
	 */
	public get text(): string {
		return this._text;
	}

	/**
	 * Set the text content for the QR code.
	 * @param value - The text content to encode
	 */
	public set text(value: string) {
		this._text = value;
	}

	/**
	 * Get the size of the QR code in pixels.
	 * @returns {number} The size in pixels
	 * @default 200
	 */
	public get size(): number {
		return this._size;
	}

	/**
	 * Set the size of the QR code in pixels.
	 * @param value - The size in pixels
	 */
	public set size(value: number) {
		this._size = value;
	}

	/**
	 * Get the margin around the QR code in pixels.
	 * @returns {number | undefined} The margin in pixels
	 */
	public get margin(): number | undefined {
		return this._margin;
	}

	/**
	 * Set the margin around the QR code in pixels.
	 * @param value - The margin in pixels
	 */
	public set margin(value: number | undefined) {
		this._margin = value;
	}

	/**
	 * Get the logo path or buffer.
	 * @returns {string | Buffer | undefined} The logo path, buffer, or undefined if no logo
	 * @default undefined
	 */
	public get logo(): string | Buffer | undefined {
		return this._logo;
	}

	/**
	 * Set the logo as a file path or buffer.
	 * @param value - The logo file path, buffer, or undefined to remove logo
	 */
	public set logo(value: string | Buffer | undefined) {
		this._logo = value;
	}

	/**
	 * Get the logo size ratio relative to QR code size.
	 * @returns {number} The logo size ratio
	 * @default 0.2
	 */
	public get logoSizeRatio(): number {
		return this._logoSizeRatio;
	}

	/**
	 * Set the logo size ratio relative to QR code size.
	 * @param value - The logo size ratio (0.0 to 1.0)
	 */
	public set logoSizeRatio(value: number) {
		this._logoSizeRatio = value;
	}

	/**
	 * Get the background color rendered behind the logo, or undefined
	 * if the backing patch is disabled.
	 * @returns {string | undefined} The logo background color in hex format
	 */
	public get logoBackgroundColor(): string | undefined {
		return this._logoBackgroundColor;
	}

	/**
	 * Set the background color rendered behind the logo. Pass `false`
	 * to disable the patch entirely.
	 * @param value - The logo background color, or `false` to disable
	 */
	public set logoBackgroundColor(value: string | false | undefined) {
		this._logoBackgroundColor =
			value === false || value === undefined ? undefined : value;
	}

	/**
	 * Get the logo padding ratio.
	 * @returns {number} The logo padding ratio per side
	 * @default 0.1
	 */
	public get logoPaddingRatio(): number {
		return this._logoPaddingRatio;
	}

	/**
	 * Set the logo padding ratio per side.
	 * @param value - The padding ratio (0.0 or higher)
	 */
	public set logoPaddingRatio(value: number) {
		this._logoPaddingRatio = value;
	}

	/**
	 * Get the background color of the QR code.
	 * @returns {string} The background color in hex format
	 * @default "#FFFFFF"
	 */
	public get backgroundColor(): string {
		return this._backgroundColor;
	}

	/**
	 * Set the background color of the QR code.
	 * @param value - The background color in hex format (e.g., "#FFFFFF")
	 */
	public set backgroundColor(value: string) {
		this._backgroundColor = value;
	}

	/**
	 * Get the foreground color of the QR code.
	 * @returns {string} The foreground color in hex format
	 * @default "#000000"
	 */
	public get foregroundColor(): string {
		return this._foregroundColor;
	}

	/**
	 * Set the foreground color of the QR code.
	 * @param value - The foreground color in hex format (e.g., "#000000")
	 */
	public set foregroundColor(value: string) {
		this._foregroundColor = value;
	}

	/**
	 * Get the error correction level of the QR code.
	 * @returns {ECLevel} The error correction level
	 * @default "H"
	 */
	public get errorCorrection(): ECLevel {
		return this._errorCorrection;
	}

	/**
	 * Set the error correction level of the QR code.
	 * Accepts initials ("L", "M", "Q", "H") or full names ("Low", "Medium", "Quartile", "High").
	 * @param value - The error correction level
	 */
	public set errorCorrection(value: ECLevel) {
		this._errorCorrection = value;
	}

	/**
	 * Get the QArt options.
	 * @returns {QArtOptions | undefined} The QArt options or undefined if not set
	 */
	public get qart(): QArtOptions | undefined {
		return this._qart;
	}

	/**
	 * Set the QArt options.
	 * @param value - The QArt options or undefined to render a standard QR code
	 */
	public set qart(value: QArtOptions | undefined) {
		this._qart = value;
	}

	/**
	 * Get the cache instance.
	 * @returns {Cacheable | undefined} The cache instance or undefined if caching is disabled
	 */
	public get cache(): Cacheable | undefined {
		return this._cache;
	}

	/**
	 * Set the cache instance.
	 * @param value - The cache instance or undefined to disable caching
	 */
	public set cache(value: Cacheable | undefined) {
		this._cache = value;
	}

	/**
	 * Generate SVG QR code with optional caching.
	 * Uses the native Rust QR engine for both simple and logo cases. The no-logo
	 * output is byte-for-byte identical to the legacy `qrcode` package.
	 * @param {toOptions} options - Generation options whether to use caching (default: true)
	 * @returns {Promise<string>} The SVG string
	 */
	public async toSvg(options?: toOptions): Promise<string> {
		return (await this.renderSvg(options)).svg;
	}

	/**
	 * Generate the SVG and tell if the result can go in the cache. The
	 * standard QR code that replaces a failed QArt code cannot, because the
	 * image can be available on the next call.
	 * @param {toOptions} options - Generation options
	 * @returns {Promise<{ svg: string; cacheable: boolean }>} The SVG string and if it can be cached
	 */
	private async renderSvg(
		options?: toOptions,
	): Promise<{ svg: string; cacheable: boolean }> {
		let result = "";
		let renderKey = `native-svg`;

		if (this._logo) {
			renderKey = `napi-svg`;
		}

		if (this._qart) {
			renderKey = `napi-qart-svg`;
		}

		// set all the options
		const qrOptions = {
			text: this._text,
			size: this._size,
			margin: this._margin,
			logo: this._logo,
			logoSizeRatio: this._logoSizeRatio,
			backgroundColor: this._backgroundColor,
			foregroundColor: this._foregroundColor,
		};

		// check the cache
		const cache = options?.cache !== false ? this._cache : undefined;
		let cacheKey: string | undefined;
		if (cache) {
			cacheKey = await this.generateCacheKey(renderKey);
			const cached = await cache.get<string>(cacheKey);
			if (cached) {
				return { svg: cached, cacheable: true };
			}
		}

		const qartSvg = this._qart
			? await this.toSvgQArt(this._qart, cache)
			: undefined;

		if (qartSvg !== undefined) {
			result = qartSvg;
		} else if (!this._logo) {
			// Native Rust port of node-qrcode that produces byte-for-byte
			// identical SVG output (path-based, crisp-edges, margin of 4 modules).
			result = this._napi.generateQrCodeSvg({
				text: this._text,
				width: qrOptions.size,
				errorCorrection: this._errorCorrection,
				darkColor: qrOptions.foregroundColor,
				lightColor: qrOptions.backgroundColor,
			});
		} else {
			// If logoPath is set, use the Rust implementation
			result = await this.toSvgNapi();
		}

		const cacheable = qartSvg !== undefined || !this._qart;
		if (cache && cacheKey && cacheable) {
			await cache.set(cacheKey, result);
		}

		return { svg: result, cacheable };
	}

	/**
	 * Generate the SVG of a QArt code. Emits an error event and returns
	 * undefined if the image cannot be loaded.
	 * @param qart - The QArt options
	 * @param cache - The cache for downloaded images, or undefined
	 * @returns {Promise<string | undefined>} The SVG string, or undefined
	 */
	private async toSvgQArt(
		qart: QArtOptions,
		cache: Cacheable | undefined,
	): Promise<string | undefined> {
		if (this._logo) {
			this.emit(QrBitEvents.warn, qartIgnoresLogoMessage);
		}

		let image: Buffer;
		try {
			image = await this.resolveQArtImage(qart.image, cache, qart.fetchOptions);
		} catch (error) {
			this.emit(
				QrBitEvents.error,
				qartImageErrorMessage((error as Error).message),
			);
			return undefined;
		}

		const result = this._napi.generateQartSvg({
			text: this._text,
			image,
			size: this._size,
			margin: this._margin,
			sizeRatio: qart.sizeRatio,
			threshold: qart.threshold,
			version: qart.version,
			errorCorrection: qart.errorCorrection,
			style: qart.style,
			color: qart.color,
			backgroundColor: this._backgroundColor,
			foregroundColor: this._foregroundColor,
		});

		if (result.matchedModules < result.targetModules * qartMatchWarningRatio) {
			this.emit(
				QrBitEvents.warn,
				qartLowMatchMessage(result.matchedModules, result.targetModules),
			);
		}

		return result.svg;
	}

	/**
	 * Load the bytes of a QArt image. A downloaded image is kept in the cache.
	 * @param image - A file path, the image bytes, or a URL
	 * @param cache - The cache for downloaded images, or undefined
	 * @returns {Promise<Buffer>} The image bytes
	 */
	private async resolveQArtImage(
		image: string | Buffer | URL,
		cache: Cacheable | undefined,
		fetchOptions: FetchLogoOptions | undefined,
	): Promise<Buffer> {
		if (Buffer.isBuffer(image)) {
			return image;
		}

		if (typeof image === "string") {
			// A string with an http or https scheme is a URL. Other strings are
			// file paths.
			if (!/^https?:\/\//i.test(image)) {
				return fs.promises.readFile(image);
			}
			image = new URL(image);
		}

		// The address rule and the size limit decide which downloads are
		// accepted, so they are part of the key.
		const cacheKey = `fetch-logo:${addressRuleKey(fetchOptions)}:${fetchOptions?.maxBytes ?? "default"}:${cacheImageValue(image)}`;
		const cached = await cache?.get<Buffer>(cacheKey);
		if (cached) {
			return Buffer.from(cached);
		}

		const logo = await fetchLogo(image, fetchOptions);
		await cache?.set(cacheKey, logo);
		return logo;
	}

	/**
	 * Generate SVG QR code using the native Rust implementation.
	 * Automatically chooses between file path and buffer functions.
	 * @returns {Promise<string>} The SVG string
	 */
	public async toSvgNapi(): Promise<string> {
		// Choose optimal path based on logo type
		if (this._logo && Buffer.isBuffer(this._logo)) {
			// Logo is already a buffer - use buffer function
			const nativeOptionsBuffer = {
				text: this._text,
				size: this._size,
				margin: this._margin,
				logoBuffer: this._logo,
				logoSizeRatio: this._logoSizeRatio,
				logoBackgroundColor: this._logoBackgroundColor,
				logoPaddingRatio: this._logoPaddingRatio,
				backgroundColor: this._backgroundColor,
				foregroundColor: this._foregroundColor,
				errorCorrection: this._errorCorrection,
			};
			return this._napi.generateQrSvgWithBuffer(nativeOptionsBuffer);
		} else {
			// Logo is a string path or undefined - use original function
			const nativeOptions = {
				text: this._text,
				size: this._size,
				margin: this._margin,
				logoPath: this._logo as string,
				logoSizeRatio: this._logoSizeRatio,
				logoBackgroundColor: this._logoBackgroundColor,
				logoPaddingRatio: this._logoPaddingRatio,
				backgroundColor: this._backgroundColor,
				foregroundColor: this._foregroundColor,
				errorCorrection: this._errorCorrection,
			};

			if (this._logo && this.isLogoString()) {
				if (!(await this.logoFileExists(this._logo as string))) {
					this.emit(
						QrBitEvents.error,
						logoFileDoesNotExistMessage(this._logo as string),
					);
				}
			}

			return this._napi.generateQrSvg(nativeOptions);
		}
	}

	/**
	 * Generate PNG QR code with optional caching.
	 * Generates the QR as Svg either in rust if it has a logo or native. Then does a conversion on it.
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @returns {Promise<Buffer>} The PNG buffer
	 */
	public async toPng(options?: toOptions): Promise<Buffer> {
		let result: Buffer;
		const renderKey = `napi-png`;

		// check the cache
		const cache = options?.cache !== false ? this._cache : undefined;
		let cacheKey: string | undefined;
		if (cache) {
			cacheKey = await this.generateCacheKey(renderKey);
			const cached = await cache.get<Buffer>(cacheKey);
			if (cached) {
				// Ensure we return a Buffer, not Uint8Array
				return Buffer.from(cached);
			}
		}

		const { svg, cacheable } = await this.renderSvg(options);
		result = QrBit.convertSvgToPng(svg);

		if (cache && cacheKey && cacheable) {
			await cache.set(cacheKey, result);
		}

		return result;
	}

	/**
	 * Generate PNG QR code and save it to a file.
	 * Creates directories if they don't exist.
	 * @param filePath - The file path where to save the PNG
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @returns {Promise<void>} Resolves when file is written
	 */
	public async toPngFile(filePath: string, options?: toOptions): Promise<void> {
		const pngBuffer = await this.toPng(options);

		// Create directory if it doesn't exist
		const dir = path.dirname(filePath);
		await fs.promises.mkdir(dir, { recursive: true });

		await fs.promises.writeFile(filePath, pngBuffer);
	}

	/**
	 * Generate JPEG QR code with optional caching.
	 * Generates the QR as SVG either in rust if it has a logo or native. Then does a conversion on it.
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @param options.quality - JPEG quality 1-100 (default: 90)
	 * @returns {Promise<Buffer>} The JPEG buffer
	 */
	public async toJpg(options?: toOptions): Promise<Buffer> {
		let result: Buffer;
		const quality = options?.quality ?? 90;
		const renderKey = `napi-jpeg-${quality}`;

		// check the cache
		const cache = options?.cache !== false ? this._cache : undefined;
		let cacheKey: string | undefined;
		if (cache) {
			cacheKey = await this.generateCacheKey(renderKey);
			const cached = await cache.get<Buffer>(cacheKey);
			if (cached) {
				// Ensure we return a Buffer, not Uint8Array
				return Buffer.from(cached);
			}
		}

		const { svg, cacheable } = await this.renderSvg(options);
		result = QrBit.convertSvgToJpeg(svg, undefined, undefined, quality);

		if (cache && cacheKey && cacheable) {
			await cache.set(cacheKey, result);
		}

		return result;
	}

	/**
	 * Generate JPEG QR code and save it to a file.
	 * Creates directories if they don't exist.
	 * @param filePath - The file path where to save the JPEG
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @param options.quality - JPEG quality 1-100 (default: 90)
	 * @returns {Promise<void>} Resolves when file is written
	 */
	public async toJpgFile(filePath: string, options?: toOptions): Promise<void> {
		const jpegBuffer = await this.toJpg(options);

		// Create directory if it doesn't exist
		const dir = path.dirname(filePath);
		await fs.promises.mkdir(dir, { recursive: true });

		await fs.promises.writeFile(filePath, jpegBuffer);
	}

	/**
	 * Generate WebP QR code with optional caching.
	 * Generates the QR as SVG either in rust if it has a logo or native. Then does a conversion on it.
	 * Note: WebP encoding uses lossless compression - quality parameter is reserved for future lossy support.
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @param options.quality - Reserved for future lossy WebP support (currently ignored)
	 * @returns {Promise<Buffer>} The WebP buffer
	 */
	public async toWebp(options?: toOptions): Promise<Buffer> {
		let result: Buffer;
		// Quality does not change the bytes, so every call shares one key.
		const renderKey = "napi-webp";

		// check the cache
		const cache = options?.cache !== false ? this._cache : undefined;
		let cacheKey: string | undefined;
		if (cache) {
			cacheKey = await this.generateCacheKey(renderKey);
			const cached = await cache.get<Buffer>(cacheKey);
			if (cached) {
				// Ensure we return a Buffer, not Uint8Array
				return Buffer.from(cached);
			}
		}

		const { svg, cacheable } = await this.renderSvg(options);
		result = QrBit.convertSvgToWebp(svg);

		if (cache && cacheKey && cacheable) {
			await cache.set(cacheKey, result);
		}

		return result;
	}

	/**
	 * Generate WebP QR code and save it to a file.
	 * Creates directories if they don't exist.
	 * @param filePath - The file path where to save the WebP
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @param options.quality - Reserved for future lossy WebP support (currently ignored)
	 * @returns {Promise<void>} Resolves when file is written
	 */
	public async toWebpFile(
		filePath: string,
		options?: toOptions,
	): Promise<void> {
		const webpBuffer = await this.toWebp(options);

		// Create directory if it doesn't exist
		const dir = path.dirname(filePath);
		await fs.promises.mkdir(dir, { recursive: true });

		await fs.promises.writeFile(filePath, webpBuffer);
	}

	/**
	 * Generate SVG QR code and save it to a file.
	 * Creates directories if they don't exist.
	 * @param filePath - The file path where to save the SVG
	 * @param options - Generation options
	 * @param options.cache - Whether to use caching (default: true)
	 * @returns {Promise<void>} Resolves when file is written
	 */
	public async toSvgFile(filePath: string, options?: toOptions): Promise<void> {
		const svgString = await this.toSvg(options);

		// Create directory if it doesn't exist
		const dir = path.dirname(filePath);
		await fs.promises.mkdir(dir, { recursive: true });

		await fs.promises.writeFile(filePath, svgString, "utf8");
	}

	/**
	 * Convert SVG content to PNG buffer using the native Rust implementation.
	 * @param svgContent - The SVG content as a string
	 * @param width - Optional width for the PNG output
	 * @param height - Optional height for the PNG output
	 * @returns {Buffer} The PNG buffer
	 */
	public static convertSvgToPng(
		svgContent: string,
		width?: number,
		height?: number,
	): Buffer {
		return nativeConvertSvgToPng(svgContent, width, height);
	}

	/**
	 * Convert SVG content to JPEG buffer using the native Rust implementation.
	 * @param svgContent - The SVG content as a string
	 * @param width - Optional width for the JPEG output
	 * @param height - Optional height for the JPEG output
	 * @param quality - Optional JPEG quality 1-100 (default: 90)
	 * @returns {Buffer} The JPEG buffer
	 */
	public static convertSvgToJpeg(
		svgContent: string,
		width?: number,
		height?: number,
		quality?: number,
	): Buffer {
		return nativeConvertSvgToJpeg(svgContent, width, height, quality);
	}

	/**
	 * Convert SVG content to WebP buffer using the native Rust implementation.
	 * Note: WebP encoding uses lossless compression - quality parameter is reserved for future lossy support.
	 * @param svgContent - The SVG content as a string
	 * @param width - Optional width for the WebP output
	 * @param height - Optional height for the WebP output
	 * @param quality - Reserved for future lossy WebP support (currently ignored)
	 * @returns {Buffer} The WebP buffer
	 */
	public static convertSvgToWebp(
		svgContent: string,
		width?: number,
		height?: number,
		quality?: number,
	): Buffer {
		return nativeConvertSvgToWebp(svgContent, width, height, quality);
	}

	/**
	 * Decode a QR code from an image buffer, Uint8Array, or file path.
	 * @param input - Image data as Buffer, Uint8Array, or file path string
	 * @returns {Promise<string | null>} The decoded text content, or null if no QR found
	 */
	public static async decode(
		input: Buffer | Uint8Array | string,
	): Promise<string | null> {
		const buffer = await QrBit.resolveInput(input);
		return nativeDecode(buffer);
	}

	/**
	 * Decode a QR code from an image with detailed results.
	 * @param input - Image data as Buffer, Uint8Array, or file path string
	 * @returns {Promise<DecodeResult>} Detailed decode result including version and ECL
	 */
	public static async decodeDetailed(
		input: Buffer | Uint8Array | string,
	): Promise<DecodeResult> {
		const buffer = await QrBit.resolveInput(input);
		return nativeDecodeDetailed(buffer) as DecodeResult;
	}

	/**
	 * Validate a QR code image with optional content validation.
	 * Layer 1 (Rust): Checks QR exists, decodes successfully, proper format.
	 * Layer 2 (TypeScript): Validates content (URL, JSON, prefix, regex).
	 * @param input - Image data as Buffer, Uint8Array, or file path string
	 * @param options - Optional content validation rules
	 * @returns {Promise<DecodeResult>} Validation result
	 */
	public static async validate(
		input: Buffer | Uint8Array | string,
		options?: ValidateOptions,
	): Promise<DecodeResult> {
		const buffer = await QrBit.resolveInput(input);
		const result = nativeValidateQr(buffer) as DecodeResult;

		if (result.valid && result.data != null && options?.content) {
			try {
				QrBit.validateDecodedPayload(result.data, options.content);
			} catch (error: unknown) {
				return {
					...result,
					valid: false,
					error: (error as Error).message,
				};
			}
		}

		return result;
	}

	/**
	 * Generate a PNG QR code and verify it remains scannable.
	 * Generates the QR, then decodes it to ensure readability.
	 * @param options - Generation options
	 * @returns {Promise<Buffer>} The verified PNG buffer
	 * @throws {Error} If the generated QR code cannot be decoded
	 */
	public async safeGeneratePng(options?: toOptions): Promise<Buffer> {
		const png = await this.toPng(options);
		const result = await QrBit.decodeDetailed(png);
		if (!result.valid) {
			throw new Error(
				`Generated QR code is not scannable: ${result.error ?? "unknown error"}`,
			);
		}

		if (result.data !== this._text) {
			throw new Error("Generated QR code content does not match input text");
		}

		return png;
	}

	/**
	 * Generate an SVG QR code and verify it remains scannable.
	 * Converts SVG to PNG internally for verification, then returns the SVG.
	 * @param options - Generation options
	 * @returns {Promise<string>} The verified SVG string
	 * @throws {Error} If the generated QR code cannot be decoded
	 */
	public async safeGenerateSvg(options?: toOptions): Promise<string> {
		const svg = await this.toSvg(options);
		const png = QrBit.convertSvgToPng(svg);
		const result = await QrBit.decodeDetailed(png);
		if (!result.valid) {
			throw new Error(
				`Generated QR code is not scannable: ${result.error ?? "unknown error"}`,
			);
		}

		if (result.data !== this._text) {
			throw new Error("Generated QR code content does not match input text");
		}

		return svg;
	}

	/**
	 * Resolve input to a Buffer for decode/validate operations.
	 * @param input - Buffer, Uint8Array, or file path string
	 * @returns {Promise<Buffer>} The resolved buffer
	 */
	private static async resolveInput(
		input: Buffer | Uint8Array | string,
	): Promise<Buffer> {
		if (typeof input === "string") {
			return fs.promises.readFile(input);
		}

		if (Buffer.isBuffer(input)) {
			return input;
		}

		return Buffer.from(input);
	}

	/**
	 * Validate decoded QR payload against content rules.
	 * @param value - The decoded string
	 * @param options - Validation options
	 * @throws {Error} If validation fails
	 */
	private static validateDecodedPayload(
		value: string,
		content: NonNullable<ValidateOptions["content"]>,
	): boolean {
		const { type, allowedHosts, allowedProtocols, startsWith, regex } = content;

		if (type === "url") {
			const url = new URL(value);
			const protocols = (allowedProtocols ?? ["http:", "https:"]).map((item) =>
				item.toLowerCase(),
			);
			if (!protocols.includes(url.protocol)) {
				throw new Error("Protocol not allowed");
			}
			if (allowedHosts && !allowedHosts.includes(url.hostname)) {
				throw new Error("Host not allowed");
			}
		}

		if (type === "json") {
			JSON.parse(value);
		}

		if (startsWith && !value.startsWith(startsWith)) {
			throw new Error("Invalid prefix");
		}

		if (regex && !new RegExp(regex).test(value)) {
			throw new Error("Regex mismatch");
		}

		return true;
	}

	/**
	 * Get the logo of a website, or the image at a URL. Use the result as
	 * `logo` or as `qart.image`. The function reads the icon links of the
	 * page, then tries `/apple-touch-icon.png` and `/favicon.ico`. It does
	 * not use a third-party favicon service. Only `http:` and `https:` URLs
	 * are accepted. Each request, redirect, icon link and fallback goes only
	 * to public addresses, unless `options.allowAddress` allows others.
	 * @param url - The website or image URL
	 * @param options - Time and size limits, and the address rule
	 * @returns {Promise<Buffer>} The image bytes
	 * @throws {Error} If the URL is not http or https, or if no image is found
	 */
	public static async fetchLogo(
		url: string | URL,
		options?: FetchLogoOptions,
	): Promise<Buffer> {
		return fetchLogo(url, options);
	}

	/**
	 * Generate a cache key based on the current QR code options.
	 * @param {string} renderKey the format that you are rendering in such as `napi-png`, `native-svg`, `napi-svg`
	 * @returns {Promise<string>} The cache key
	 */
	public async generateCacheKey(renderKey: string): Promise<string> {
		const qrOptions = {
			text: this._text,
			size: this._size,
			margin: this._margin,
			logo: this._logo || undefined,
			logoSizeRatio: this._logoSizeRatio,
			logoBackgroundColor: this._logoBackgroundColor,
			logoPaddingRatio: this._logoPaddingRatio,
			backgroundColor: this._backgroundColor,
			foregroundColor: this._foregroundColor,
			errorCorrection: this._errorCorrection,
			qart: this._qart && {
				...this._qart,
				image: cacheImageValue(this._qart.image),
				fetchOptions: this._qart.fetchOptions && {
					...this._qart.fetchOptions,
					allowAddress: addressRuleKey(this._qart.fetchOptions),
				},
			},
			renderKey,
		};

		const cache = this._cache || new Cacheable();

		return cache.hash(qrOptions);
	}

	/**
	 * Check if the logo is a string (file path).
	 * @returns {boolean} True if logo is a string, false otherwise
	 */
	public isLogoString(): boolean {
		return typeof this._logo === "string";
	}

	/**
	 * Check if a logo file exists at the specified path.
	 * @param filePath - The file path to check
	 * @returns {Promise<boolean>} True if file exists, false otherwise
	 */
	public async logoFileExists(filePath: string): Promise<boolean> {
		try {
			await fs.promises.access(filePath, fs.constants.F_OK);
			return true;
		} catch (_error) {
			return false;
		}
	}
}
