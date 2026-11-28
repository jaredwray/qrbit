import fs from "node:fs";
import { faker } from "@faker-js/faker";
import { Cacheable } from "cacheable";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QrBit } from "../src/qrbit";

const testLogoPath = "test/fixtures/test_logo_large.png";
const testLogoPathSmall = "test/fixtures/test_logo_small.png";

describe("QrBit Class", () => {
	it("should create a QrBit instance with default options", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr).toBeInstanceOf(QrBit);
	});

	it("should generate SVG output", async () => {
		const text = faker.person.fullName();
		const qr = new QrBit({ text });
		const svg = await qr.toSvg();

		expect(typeof svg).toBe("string");
		expect(svg).toContain("<svg");
		expect(svg).toContain("</svg>");
		// SVG should not contain explicit width/height when margin is undefined
		expect(svg).toContain("viewBox=");
	});

	it("should generate SVG output with logo path", async () => {
		const text = faker.person.fullName();
		const qr = new QrBit({ text, logo: testLogoPathSmall });
		const svg = await qr.toSvg();

		expect(typeof svg).toBe("string");
		expect(svg).toContain("<svg");
		expect(svg).toContain("</svg>");
		expect(svg).toContain('width="240"');
		expect(svg).toContain('height="240"');
		expect(svg).toContain("data:image/png;base64,"); // Should contain base64 data URL
	});

	it("should generate PNG output", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		const png = await qr.toPng();

		expect(png).toBeInstanceOf(Buffer);
		expect(png.length).toBeGreaterThan(0);
		// Check PNG signature
		expect(png[0]).toBe(0x89);
		expect(png[1]).toBe(0x50);
		expect(png[2]).toBe(0x4e);
		expect(png[3]).toBe(0x47);
	});

	it("should support method chaining", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		qr.size = 300;
		qr.margin = 30;
		qr.backgroundColor = "#FF0000";
		qr.foregroundColor = "#00FF00";

		const result = await qr.toSvg();
		expect(result).toContain("<svg");
	});

	it("should accept custom colors", async () => {
		const qr = new QrBit({
			text: faker.internet.url(),
			backgroundColor: "#FF0000",
			foregroundColor: "#0000FF",
		});

		const svg = await qr.toSvg();
		expect(svg).toContain("#FF0000"); // red background
		expect(svg).toContain("#0000FF"); // blue foreground
	});
});

describe("QrBit Properties", () => {
	it("should get and set text property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.text).toBe(text);

		qr.text = "New Text";
		expect(qr.text).toBe("New Text");
	});

	it("should get and set size property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.size).toBe(200); // default value

		qr.size = 300;
		expect(qr.size).toBe(300);
	});

	it("should get and set margin property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.margin).toBeUndefined(); // default value

		qr.margin = 30;
		expect(qr.margin).toBe(30);
	});

	it("should get and set logoPath property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.logo).toBeUndefined(); // default value

		qr.logo = "path/to/logo.png";
		expect(qr.logo).toBe("path/to/logo.png");
	});

	it("should get and set logoSizeRatio property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.logoSizeRatio).toBe(0.2); // default value

		qr.logoSizeRatio = 0.5;
		expect(qr.logoSizeRatio).toBe(0.5);
	});

	it("should get and set backgroundColor property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.backgroundColor).toBe("#FFFFFF"); // default value

		qr.backgroundColor = "#FF0000";
		expect(qr.backgroundColor).toBe("#FF0000");
	});

	it("should get and set foregroundColor property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.foregroundColor).toBe("#000000"); // default value

		qr.foregroundColor = "#0000FF";
		expect(qr.foregroundColor).toBe("#0000FF");
	});

	it("should get and set errorCorrection property", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		expect(qr.errorCorrection).toBe("H"); // default value

		qr.errorCorrection = "L";
		expect(qr.errorCorrection).toBe("L");
	});

	it("should initialize with custom values", () => {
		const text = faker.string.alphanumeric(20);
		const qr = new QrBit({
			text,
			size: 150,
			margin: 10,
			logo: "logo.png",
			logoSizeRatio: 0.3,
			backgroundColor: "#FFFF00",
			foregroundColor: "#FF00FF",
			errorCorrection: "H",
		});

		expect(qr.text).toBe(text);
		expect(qr.size).toBe(150);
		expect(qr.margin).toBe(10);
		expect(qr.logo).toBe("logo.png");
		expect(qr.logoSizeRatio).toBe(0.3);
		expect(qr.backgroundColor).toBe("#FFFF00");
		expect(qr.foregroundColor).toBe("#FF00FF");
		expect(qr.errorCorrection).toBe("H");
	});

	it("should use properties when generating QR code", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		qr.size = 100;
		qr.margin = 5;
		qr.backgroundColor = "#FF0000";
		qr.foregroundColor = "#0000FF";

		const svg = await qr.toSvg();

		expect(svg).toContain("#FF0000"); // red background
		expect(svg).toContain("#0000FF"); // blue foreground
	});
});

describe("Error Handling", () => {
	it("should handle invalid logo path gracefully", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({
			text,
			logo: "/nonexistent/path/logo.png",
		});

		// Should throw an error when trying to generate
		await expect(qr.toSvg()).rejects.toThrow();
	});

	it("should handle invalid color formats", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({
			text,
			backgroundColor: "invalid-color",
		});

		await expect(qr.toSvg()).rejects.toThrow();
	});

	it("rejects a non-ASCII color instead of stopping the process", async () => {
		const logo = fs.readFileSync("test/fixtures/test_logo_small.png");
		const qr = new QrBit({
			text: "color",
			logo,
			backgroundColor: "#你好",
		});
		await expect(qr.toSvg()).rejects.toThrow("Color must be in #RRGGBB format");
	});

	it("rejects text that cannot fit in a QR code before it builds a large graph", async () => {
		const qr = new QrBit({ text: "0A".repeat(50_000), cache: false });
		const start = performance.now();
		await expect(qr.toSvg()).rejects.toThrow(
			"The amount of data is too big to be stored in a QR Code",
		);
		expect(performance.now() - start).toBeLessThan(200);
	});

	it("should handle empty text", () => {
		expect(() => new QrBit({ text: "" })).not.toThrow();
	});

	it("should test setLogo with sizeRatio parameter", () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });
		qr.logo = "test.png";
		qr.logoSizeRatio = 0.5;
		expect(qr).toBeInstanceOf(QrBit);
		expect(qr.logoSizeRatio).toBe(0.5);
		expect(qr.logo).toBe("test.png");
	});

	it("should generate QR code with logo using testLogoPath", async () => {
		const qr = new QrBit({
			text: faker.internet.url(),
			logo: testLogoPath,
		});

		const result = await qr.toSvg();

		expect(result).toContain("<svg");
	});
});

describe("Error Correction", () => {
	it("should generate different SVG output for different error correction levels via native path", async () => {
		const text = faker.internet.url();
		const qrL = new QrBit({ text, errorCorrection: "L" });
		const qrH = new QrBit({ text, errorCorrection: "H" });
		const qrLow = new QrBit({ text, errorCorrection: "Low" });
		const qrHigh = new QrBit({ text, errorCorrection: "High" });

		const svgL = await qrL.toSvg();
		const svgH = await qrH.toSvg();
		const svgLow = await qrLow.toSvg();
		const svgHigh = await qrHigh.toSvg();

		expect(svgL).toContain("<svg");
		expect(svgH).toContain("<svg");
		expect(svgL).not.toEqual(svgH);
		expect(svgLow).toEqual(svgL);
		expect(svgHigh).toEqual(svgH);
	});

	it("should generate different SVG output for different error correction levels via napi path", async () => {
		const text = faker.internet.url();
		const qrL = new QrBit({
			text,
			errorCorrection: "L",
			logo: testLogoPathSmall,
		});
		const qrH = new QrBit({
			text,
			errorCorrection: "H",
			logo: testLogoPathSmall,
		});
		const qrLow = new QrBit({
			text,
			errorCorrection: "Low",
			logo: testLogoPathSmall,
		});
		const qrHigh = new QrBit({
			text,
			errorCorrection: "High",
			logo: testLogoPathSmall,
		});

		const svgL = await qrL.toSvg();
		const svgH = await qrH.toSvg();
		const svgLow = await qrLow.toSvg();
		const svgHigh = await qrHigh.toSvg();

		expect(svgL).toContain("<svg");
		expect(svgH).toContain("<svg");
		expect(svgL).not.toEqual(svgH);
		expect(svgLow).toEqual(svgL);
		expect(svgHigh).toEqual(svgH);
	});

	it("should generate valid SVG for all error correction levels", async () => {
		const text = faker.internet.url();

		for (const level of [
			"L",
			"M",
			"Q",
			"H",
			"Low",
			"Medium",
			"Quartile",
			"High",
		] as const) {
			const qr = new QrBit({ text, errorCorrection: level });
			const svg = await qr.toSvg();
			expect(svg).toContain("<svg");
			expect(svg).toContain("</svg>");
		}
	});

	it("should produce same output for initial and full name", async () => {
		const text = faker.internet.url();

		const qrInitial = new QrBit({ text, errorCorrection: "H" });
		const qrFullName = new QrBit({ text, errorCorrection: "High" });

		const svgInitial = await qrInitial.toSvg();
		const svgFullName = await qrFullName.toSvg();

		expect(svgInitial).toEqual(svgFullName);
	});
});

describe("Edge Cases", () => {
	it("should handle very long text", async () => {
		const longText = "A".repeat(1000);
		const qr = new QrBit({ text: longText });

		const result = await qr.toSvg();
		expect(result).toContain("<svg");
	});

	it("should handle special characters", async () => {
		const specialText =
			"你好 🌍 https://example.com/path?param=value&other=123";
		const qr = new QrBit({ text: specialText });

		const svg = await qr.toSvg();
		expect(svg).toContain("<svg");
	});
});

describe("Caching", () => {
	it("should be able to set caching to false", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, cache: false });

		expect(qr.cache).toBeUndefined();
	});

	it("should be able to set caching to true", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, cache: true });

		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		expect(qr.cache?.ttl).toBe("1h");
	});

	it("drops the oldest default cache entry after 128 codes", async () => {
		const qr = new QrBit({ text: "seed" });
		expect(qr.cache?.ttl).toBe("1h");
		const first = await qr.generateCacheKey("native-svg");
		await qr.toSvg();
		for (let index = 0; index < 128; index++) {
			qr.text = `seed-${index}`;
			await qr.toSvg();
		}
		expect(await qr.cache?.has(first)).toBe(false);
		expect(await qr.cache?.has(await qr.generateCacheKey("native-svg"))).toBe(
			true,
		);
	});

	it("should be able to set caching to Cacheable", async () => {
		const text = faker.internet.url();
		const cache = new Cacheable();
		const qr = new QrBit({ text, cache });

		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		expect(qr.cache).toBe(cache);
	});

	it("should be able to set the cache property to Cacheable", async () => {
		const text = faker.internet.url();
		const cache = new Cacheable();
		const qr = new QrBit({ text, cache: false });
		expect(qr.cache).toBeUndefined();

		qr.cache = cache;

		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		expect(qr.cache).toBe(cache);
	});

	it("should cache svg QR codes by default", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const result1 = await qr.toSvg();
		const result2 = await qr.toSvg();

		expect(result1).toEqual(result2);

		const cacheKey = await qr.generateCacheKey(`native-svg`);
		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		const has = await qr.cache?.has(cacheKey);
		expect(has).toBe(true);
	});

	it("should not use cache on svg when useCache is false", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const result1 = await qr.toSvg({ cache: false });
		const result2 = await qr.toSvg({ cache: false });

		expect(result1).toEqual(result2);

		const cacheKey = await qr.generateCacheKey(`native-svg`);
		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		const has = await qr.cache?.has(cacheKey);
		expect(has).toBe(false);
	});

	it("should cache png QR codes by default", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const result1 = await qr.toPng();
		const result2 = await qr.toPng();

		expect(result1).toEqual(result2);

		const cacheKey = await qr.generateCacheKey(`napi-png`);
		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		const has = await qr.cache?.has(cacheKey);
		expect(has).toBe(true);
	});

	it("should not use cache on png when useCache is false", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const result1 = await qr.toPng({ cache: false });
		const result2 = await qr.toPng({ cache: false });

		expect(result1).toEqual(result2);

		const cacheKey = await qr.generateCacheKey(`napi-png`);
		expect(qr.cache).toBeDefined();
		expect(qr.cache).toBeInstanceOf(Cacheable);
		const has = await qr.cache?.has(cacheKey);
		expect(has).toBe(false);
	});
});

describe("Buffer Logo", () => {
	it("should generate SVG QR code with logo from buffer", async () => {
		const logoBuffer = fs.readFileSync(testLogoPath);
		const text = faker.internet.url();

		// Import the native function directly
		const qr = new QrBit({ text, logo: logoBuffer });

		const svg = await qr.toSvgNapi();

		expect(typeof svg).toBe("string");
		expect(svg).toContain("<svg");
		expect(svg).toContain("</svg>");
		expect(svg).toContain("data:image/png;base64,"); // Should contain base64 data URL
	});
});

describe("File Operations", () => {
	const tempDir = "./test/temp/qrbit-file-ops";
	const testPngPath = `${tempDir}/test-qr.png`;
	const testSvgPath = `${tempDir}/test-qr.svg`;

	beforeEach(async () => {
		// Create temp directory
		if (!fs.existsSync(tempDir)) {
			fs.mkdirSync(tempDir, { recursive: true });
		}
	});

	afterEach(async () => {
		// Clean up test files
		if (fs.existsSync(testPngPath)) {
			fs.unlinkSync(testPngPath);
		}
		if (fs.existsSync(testSvgPath)) {
			fs.unlinkSync(testSvgPath);
		}
		// Clean up any nested directories that might have been created
		try {
			if (fs.existsSync(`${tempDir}/nested`)) {
				fs.rmSync(`${tempDir}/nested`, { recursive: true });
			}
		} catch {
			// Directory doesn't exist, ignore
		}
		// Remove temp directory if empty
		try {
			fs.rmdirSync(tempDir);
		} catch {
			// Directory not empty or doesn't exist, ignore
		}
	});

	it("should save PNG QR code to file", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		await qr.toPngFile(testPngPath);

		// Verify file exists
		expect(fs.existsSync(testPngPath)).toBe(true);

		// Verify file content is valid PNG
		const fileBuffer = fs.readFileSync(testPngPath);
		expect(fileBuffer).toBeInstanceOf(Buffer);
		expect(fileBuffer.length).toBeGreaterThan(0);

		// Check PNG signature
		expect(fileBuffer[0]).toBe(0x89);
		expect(fileBuffer[1]).toBe(0x50);
		expect(fileBuffer[2]).toBe(0x4e);
		expect(fileBuffer[3]).toBe(0x47);
	});

	it("should save PNG QR code with logo to file", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, logo: testLogoPath });

		await qr.toPngFile(testPngPath);

		// Verify file exists
		expect(fs.existsSync(testPngPath)).toBe(true);

		// Verify file content is valid PNG
		const fileBuffer = fs.readFileSync(testPngPath);
		expect(fileBuffer).toBeInstanceOf(Buffer);
		expect(fileBuffer.length).toBeGreaterThan(0);

		// Check PNG signature
		expect(fileBuffer[0]).toBe(0x89);
		expect(fileBuffer[1]).toBe(0x50);
		expect(fileBuffer[2]).toBe(0x4e);
		expect(fileBuffer[3]).toBe(0x47);
	});

	it("should save PNG QR code to file with caching disabled", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		await qr.toPngFile(testPngPath, { cache: false });

		// Verify file exists
		expect(fs.existsSync(testPngPath)).toBe(true);

		// Verify file content is valid PNG
		const fileBuffer = fs.readFileSync(testPngPath);
		expect(fileBuffer).toBeInstanceOf(Buffer);
		expect(fileBuffer.length).toBeGreaterThan(0);
	});

	it("should create directories if they don't exist", async () => {
		const deepPath = `${tempDir}/nested/deep/test-qr.png`;
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		// This should create the nested directories
		await qr.toPngFile(deepPath);

		// Verify file exists
		expect(fs.existsSync(deepPath)).toBe(true);

		// Clean up the nested file and directories
		fs.unlinkSync(deepPath);
		fs.rmSync(`${tempDir}/nested`, { recursive: true });
	});

	it("should save SVG QR code to file", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		await qr.toSvgFile(testSvgPath);

		// Verify file exists
		expect(fs.existsSync(testSvgPath)).toBe(true);

		// Verify file content is valid SVG
		const fileContent = fs.readFileSync(testSvgPath, "utf8");
		expect(typeof fileContent).toBe("string");
		expect(fileContent.length).toBeGreaterThan(0);

		// Check SVG structure
		expect(fileContent).toContain("<svg");
		expect(fileContent).toContain("</svg>");
		// SVG should not contain explicit width/height when margin is undefined
		expect(fileContent).toContain("viewBox=");
	});

	it("should save SVG QR code with logo to file", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, logo: testLogoPath });

		await qr.toSvgFile(testSvgPath);

		// Verify file exists
		expect(fs.existsSync(testSvgPath)).toBe(true);

		// Verify file content is valid SVG
		const fileContent = fs.readFileSync(testSvgPath, "utf8");
		expect(typeof fileContent).toBe("string");
		expect(fileContent.length).toBeGreaterThan(0);

		// Check SVG structure and logo embedding
		expect(fileContent).toContain("<svg");
		expect(fileContent).toContain("</svg>");
		expect(fileContent).toContain('width="240"');
		expect(fileContent).toContain('height="240"');
		expect(fileContent).toContain("data:image/png;base64,"); // Should contain base64 data URL
	});

	it("should save SVG QR code to file with caching disabled", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		await qr.toSvgFile(testSvgPath, { cache: false });

		// Verify file exists
		expect(fs.existsSync(testSvgPath)).toBe(true);

		// Verify file content is valid SVG
		const fileContent = fs.readFileSync(testSvgPath, "utf8");
		expect(typeof fileContent).toBe("string");
		expect(fileContent.length).toBeGreaterThan(0);
		expect(fileContent).toContain("<svg");
		expect(fileContent).toContain("</svg>");
	});

	it("should create directories for SVG files if they don't exist", async () => {
		const deepSvgPath = `${tempDir}/nested/deep/test-qr.svg`;
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		// This should create the nested directories
		await qr.toSvgFile(deepSvgPath);

		// Verify file exists
		expect(fs.existsSync(deepSvgPath)).toBe(true);

		// Verify file content
		const fileContent = fs.readFileSync(deepSvgPath, "utf8");
		expect(fileContent).toContain("<svg");
		expect(fileContent).toContain("</svg>");

		// Clean up the nested file (cleanup will handle directories)
		fs.unlinkSync(deepSvgPath);
	});
});

describe("Logo File Validation", () => {
	const tempDir = "./test/temp/qrbit-logo-validation";
	const existingFile = `${tempDir}/existing.txt`;
	const nonExistentFile = `${tempDir}/does-not-exist.txt`;

	beforeEach(async () => {
		// Create temp directory and test file
		if (!fs.existsSync(tempDir)) {
			fs.mkdirSync(tempDir, { recursive: true });
		}
		fs.writeFileSync(existingFile, "test content");
	});

	afterEach(async () => {
		// Clean up test files
		if (fs.existsSync(existingFile)) {
			fs.unlinkSync(existingFile);
		}
		// Remove temp directory if empty
		try {
			fs.rmdirSync(tempDir);
		} catch {
			// Directory not empty or doesn't exist, ignore
		}
	});

	it("should return true for existing file", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const exists = await qr.logoFileExists(existingFile);
		expect(exists).toBe(true);
	});

	it("should return false for non-existent file", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const exists = await qr.logoFileExists(nonExistentFile);
		expect(exists).toBe(false);
	});

	it("should return false for empty path", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		const exists = await qr.logoFileExists("");
		expect(exists).toBe(false);
	});

	it("should validate logo files", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text });

		// Should return true for test logo file
		const logoExists = await qr.logoFileExists(testLogoPath);
		expect(logoExists).toBe(true);

		// Should return false for non-existent logo
		const nonExistentLogoExists = await qr.logoFileExists(
			"/non/existent/logo.png",
		);
		expect(nonExistentLogoExists).toBe(false);
	});
});

describe("Logo File Validation in Methods", () => {
	it("should emit error when logo file does not exist in toSvgNapi", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, logo: "/non/existent/logo.png" });

		let errorEmitted = false;
		let errorMessage = "";

		// Listen for error event
		qr.on("error", (message: string) => {
			errorEmitted = true;
			errorMessage = message;
		});

		// Should still generate SVG but emit error
		const svg = await qr.toSvgNapi();

		expect(errorEmitted).toBe(true);
		expect(errorMessage).toBe(
			"Logo file not found: /non/existent/logo.png. Proceeding without logo.",
		);
		expect(typeof svg).toBe("string");
		expect(svg).toContain("<svg");
	});

	it("should not emit error when logo file exists", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, logo: testLogoPath });

		let errorEmitted = false;

		// Listen for error event
		qr.on("error", () => {
			errorEmitted = true;
		});

		// Should generate without error
		await qr.toSvgNapi();

		expect(errorEmitted).toBe(false);
	});
});

describe("SVG to PNG Conversion", () => {
	it("should convert SVG content to PNG buffer using static method", () => {
		const svgContent =
			'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="red"/></svg>';

		const pngBuffer = QrBit.convertSvgToPng(svgContent);

		expect(pngBuffer).toBeInstanceOf(Buffer);
		expect(pngBuffer.length).toBeGreaterThan(0);
		// Check PNG signature
		expect(pngBuffer[0]).toBe(0x89);
		expect(pngBuffer[1]).toBe(0x50);
		expect(pngBuffer[2]).toBe(0x4e);
		expect(pngBuffer[3]).toBe(0x47);
	});

	it("should convert SVG to PNG with custom dimensions", () => {
		const svgContent =
			'<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><circle cx="25" cy="25" r="20" fill="blue"/></svg>';

		const pngBuffer = QrBit.convertSvgToPng(svgContent, 200, 200);

		expect(pngBuffer).toBeInstanceOf(Buffer);
		expect(pngBuffer.length).toBeGreaterThan(0);
		// Check PNG signature
		expect(pngBuffer[0]).toBe(0x89);
		expect(pngBuffer[1]).toBe(0x50);
		expect(pngBuffer[2]).toBe(0x4e);
		expect(pngBuffer[3]).toBe(0x47);
	});

	it("should convert QR code SVG to PNG using instance method", async () => {
		const text = faker.internet.url();
		const qr = new QrBit({ text, size: 150, margin: 10 });

		const pngBuffer = await qr.toPng();

		expect(pngBuffer).toBeInstanceOf(Buffer);
		expect(pngBuffer.length).toBeGreaterThan(0);
		// Check PNG signature
		expect(pngBuffer[0]).toBe(0x89);
		expect(pngBuffer[1]).toBe(0x50);
		expect(pngBuffer[2]).toBe(0x4e);
		expect(pngBuffer[3]).toBe(0x47);
	});

	it("should handle invalid SVG content gracefully", () => {
		const invalidSvg = "not valid svg content";

		expect(() => {
			QrBit.convertSvgToPng(invalidSvg);
		}).toThrow();
	});
});

describe("QrBit Decode", () => {
	it("should decode a generated PNG QR code", async () => {
		const text = "https://example.com";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});

	it("should decode a generated PNG with logo", async () => {
		const text = "hello world";
		const qr = new QrBit({
			text,
			logo: testLogoPathSmall,
			errorCorrection: "H",
		});
		const png = await qr.toPng();
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});

	it("should return null for non-QR image", async () => {
		// Create a small solid white PNG (no QR code)
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="white"/></svg>';
		const png = QrBit.convertSvgToPng(svg);
		const decoded = await QrBit.decode(png);
		expect(decoded).toBeNull();
	});

	it("should decode detailed with version and ecl info", async () => {
		const text = "detailed test";
		const qr = new QrBit({ text, errorCorrection: "H" });
		const png = await qr.toPng();
		const result = await QrBit.decodeDetailed(png);
		expect(result.valid).toBe(true);
		expect(result.data).toBe(text);
		expect(result.format).toBe("qr");
		expect(result.version).toBeGreaterThan(0);
		expect(result.ecl).toBe("H");
		expect(result.error).toBeUndefined();
	});

	it("should return invalid DecodeResult for non-QR image", async () => {
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="white"/></svg>';
		const png = QrBit.convertSvgToPng(svg);
		const result = await QrBit.decodeDetailed(png);
		expect(result.valid).toBe(false);
		expect(result.data).toBeUndefined();
		expect(result.error).toBeDefined();
	});

	it("should decode from Uint8Array input", async () => {
		const text = "uint8 test";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const uint8 = new Uint8Array(png);
		const decoded = await QrBit.decode(uint8);
		expect(decoded).toBe(text);
	});

	it("should decode from file path", async () => {
		const text = "file path test";
		const qr = new QrBit({ text });
		const filePath = "test/fixtures/decode_test.png";
		await qr.toPngFile(filePath);
		const decoded = await QrBit.decode(filePath);
		expect(decoded).toBe(text);
		// cleanup
		await fs.promises.unlink(filePath);
	});

	it("should decode QR codes with different error correction levels", async () => {
		for (const ecl of ["L", "M", "Q", "H"] as const) {
			const text = `ecl-${ecl}-test`;
			const qr = new QrBit({ text, errorCorrection: ecl });
			const png = await qr.toPng();
			const result = await QrBit.decodeDetailed(png);
			expect(result.valid).toBe(true);
			expect(result.data).toBe(text);
			expect(result.ecl).toBe(ecl);
		}
	});

	it("should decode QR codes with special characters", async () => {
		const text = "https://example.com/?q=hello&lang=en#section";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});
});

describe("QrBit Validate", () => {
	it("should validate a correct QR code", async () => {
		const text = "https://example.com";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png);
		expect(result.valid).toBe(true);
		expect(result.data).toBe(text);
	});

	it("should validate with URL content type and allowed hosts", async () => {
		const text = "https://example.com/page";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "url", allowedHosts: ["example.com"] },
		});
		expect(result.valid).toBe(true);
	});

	it("should fail validation with disallowed host", async () => {
		const text = "https://evil.com/phishing";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "url", allowedHosts: ["example.com"] },
		});
		expect(result.valid).toBe(false);
		expect(result.error).toBe("Host not allowed");
	});

	it("should validate with JSON content type", async () => {
		const text = '{"key": "value"}';
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "json" },
		});
		expect(result.valid).toBe(true);
	});

	it("should fail validation with invalid JSON content", async () => {
		const text = "not json";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "json" },
		});
		expect(result.valid).toBe(false);
		expect(result.error).toBeDefined();
	});

	it("should validate with startsWith check", async () => {
		const text = "https://example.com/path";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { startsWith: "https://" },
		});
		expect(result.valid).toBe(true);
	});

	it("should fail validation with wrong prefix", async () => {
		const text = "http://example.com";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { startsWith: "https://" },
		});
		expect(result.valid).toBe(false);
		expect(result.error).toBe("Invalid prefix");
	});

	it("should validate with regex check", async () => {
		const text = "ABC-123";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { regex: "^[A-Z]+-\\d+$" },
		});
		expect(result.valid).toBe(true);
	});

	it("should fail validation with regex mismatch", async () => {
		const text = "abc-xyz";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { regex: "^[A-Z]+-\\d+$" },
		});
		expect(result.valid).toBe(false);
		expect(result.error).toBe("Regex mismatch");
	});

	it("should return invalid for non-QR image", async () => {
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="white"/></svg>';
		const png = QrBit.convertSvgToPng(svg);
		const result = await QrBit.validate(png);
		expect(result.valid).toBe(false);
	});

	it("should validate without content options (QR-level only)", async () => {
		const text = "just plain text";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png);
		expect(result.valid).toBe(true);
		expect(result.data).toBe(text);
	});
});

describe("QrBit Safe Generate", () => {
	it("should safely generate a PNG", async () => {
		const text = "safe png test";
		const qr = new QrBit({ text });
		const png = await qr.safeGeneratePng();
		expect(png).toBeInstanceOf(Buffer);
		expect(png.length).toBeGreaterThan(0);
		// Verify it's a valid PNG
		expect(png[0]).toBe(0x89);
		expect(png[1]).toBe(0x50);
	});

	it("should safely generate an SVG", async () => {
		const text = "safe svg test";
		const qr = new QrBit({ text });
		const svg = await qr.safeGenerateSvg();
		expect(typeof svg).toBe("string");
		expect(svg).toContain("<svg");
	});

	it("should safely generate PNG with logo", async () => {
		const text = "safe logo test";
		const qr = new QrBit({
			text,
			logo: testLogoPathSmall,
			errorCorrection: "H",
		});
		const png = await qr.safeGeneratePng();
		expect(png).toBeInstanceOf(Buffer);
		// Verify the generated QR decodes correctly
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});

	it("should safely generate SVG with logo", async () => {
		const text = "safe svg logo test";
		const qr = new QrBit({
			text,
			logo: testLogoPathSmall,
			errorCorrection: "H",
		});
		const svg = await qr.safeGenerateSvg();
		expect(svg).toContain("<svg");
		expect(svg).toContain("data:image/png;base64,");
	});

	it("should roundtrip: generate then decode matches original text", async () => {
		const text = "https://github.com/jaredwray/qrbit";
		const qr = new QrBit({ text });
		const png = await qr.safeGeneratePng();
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});

	it("should safely generate with custom colors", async () => {
		const text = "colored qr test";
		const qr = new QrBit({
			text,
			backgroundColor: "#FFFFFF",
			foregroundColor: "#000000",
		});
		const png = await qr.safeGeneratePng();
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});
});

describe("Logo Background Patch", () => {
	function countOccurrences(haystack: string, needle: string): number {
		let count = 0;
		let idx = haystack.indexOf(needle);
		while (idx !== -1) {
			count++;
			idx = haystack.indexOf(needle, idx + needle.length);
		}
		return count;
	}

	it("should default logoBackgroundColor to backgroundColor", () => {
		const qr = new QrBit({
			text: "default patch",
			logo: testLogoPathSmall,
			backgroundColor: "#ABCDEF",
		});
		expect(qr.logoBackgroundColor).toBe("#ABCDEF");
	});

	it("should default logoPaddingRatio to 0.1", () => {
		const qr = new QrBit({ text: "default padding" });
		expect(qr.logoPaddingRatio).toBe(0.1);
	});

	it("should render a backing rect by default for logo SVG", async () => {
		const qr = new QrBit({
			text: "patch present",
			logo: testLogoPathSmall,
			backgroundColor: "#FFFFFF",
		});
		const svg = await qr.toSvg();
		// QR background rect uses 100% sizing; the patch is a sized rect with the same fill.
		expect(svg).toContain('fill="rgb(255,255,255)"');
		// Two rect elements with the white fill: one full-canvas background,
		// one logo backing patch.
		expect(
			countOccurrences(svg, 'fill="rgb(255,255,255)"'),
		).toBeGreaterThanOrEqual(2);
	});

	it("should not render a backing rect when logoBackgroundColor is false", async () => {
		const qr = new QrBit({
			text: "no patch",
			logo: testLogoPathSmall,
			logoBackgroundColor: false,
			backgroundColor: "#FFFFFF",
		});
		const svg = await qr.toSvg();
		expect(qr.logoBackgroundColor).toBeUndefined();
		// Only the full-canvas background uses the white fill.
		expect(countOccurrences(svg, 'fill="rgb(255,255,255)"')).toBe(1);
	});

	it("should honor a custom logoBackgroundColor", async () => {
		const qr = new QrBit({
			text: "custom patch",
			logo: testLogoPathSmall,
			logoBackgroundColor: "#FF00FF",
			backgroundColor: "#FFFFFF",
		});
		const svg = await qr.toSvg();
		expect(svg).toContain('fill="rgb(255,0,255)"');
	});

	it("should size the patch using logoPaddingRatio", async () => {
		const baseOptions = {
			text: "padding compare",
			logo: testLogoPathSmall,
			size: 200,
			logoSizeRatio: 0.2,
			backgroundColor: "#FFFFFF",
		};
		const noPad = await new QrBit({
			...baseOptions,
			logoPaddingRatio: 0,
		}).toSvg();
		const padded = await new QrBit({
			...baseOptions,
			logoPaddingRatio: 0.25,
		}).toSvg();
		// With padding 0 the patch matches the logo dimensions (40x40 for size 200, ratio 0.2)
		expect(noPad).toContain('width="40"');
		// With padding 0.25 per side the patch is 60x60.
		expect(padded).toContain('width="60"');
	});

	it("should render a buffer-logo SVG with a backing rect by default", async () => {
		const logoBuffer = fs.readFileSync(testLogoPathSmall);
		const qr = new QrBit({
			text: "buffer patch",
			logo: logoBuffer,
			backgroundColor: "#FFFFFF",
		});
		const svg = await qr.toSvgNapi();
		expect(
			countOccurrences(svg, 'fill="rgb(255,255,255)"'),
		).toBeGreaterThanOrEqual(2);
	});

	it("should produce different cache keys when logoBackgroundColor changes", async () => {
		const text = "cache invalidation";
		const qrWith = new QrBit({
			text,
			logo: testLogoPathSmall,
			logoBackgroundColor: "#FFFFFF",
		});
		const qrWithout = new QrBit({
			text,
			logo: testLogoPathSmall,
			logoBackgroundColor: false,
		});
		const keyWith = await qrWith.generateCacheKey("napi-svg");
		const keyWithout = await qrWithout.generateCacheKey("napi-svg");
		expect(keyWith).not.toBe(keyWithout);
	});

	it("should produce different cache keys when logoPaddingRatio changes", async () => {
		const text = "padding cache";
		const qrA = new QrBit({
			text,
			logo: testLogoPathSmall,
			logoPaddingRatio: 0.1,
		});
		const qrB = new QrBit({
			text,
			logo: testLogoPathSmall,
			logoPaddingRatio: 0.3,
		});
		const keyA = await qrA.generateCacheKey("napi-svg");
		const keyB = await qrB.generateCacheKey("napi-svg");
		expect(keyA).not.toBe(keyB);
	});

	it("should expose getter and setter for logoBackgroundColor", () => {
		const qr = new QrBit({ text: "setter" });
		qr.logoBackgroundColor = "#112233";
		expect(qr.logoBackgroundColor).toBe("#112233");
		qr.logoBackgroundColor = false;
		expect(qr.logoBackgroundColor).toBeUndefined();
	});

	it("should expose getter and setter for logoPaddingRatio", () => {
		const qr = new QrBit({ text: "setter ratio" });
		qr.logoPaddingRatio = 0.25;
		expect(qr.logoPaddingRatio).toBe(0.25);
	});

	it("should keep generated QR scannable with default backing patch", async () => {
		const text = "scannable with patch";
		const qr = new QrBit({
			text,
			logo: testLogoPathSmall,
			errorCorrection: "H",
		});
		const png = await qr.safeGeneratePng();
		const decoded = await QrBit.decode(png);
		expect(decoded).toBe(text);
	});
});

describe("QrBit Default ECL", () => {
	it("should default to H error correction level", () => {
		const qr = new QrBit({ text: "test" });
		expect(qr.errorCorrection).toBe("H");
	});

	it("should allow overriding default ECL", () => {
		const qr = new QrBit({ text: "test", errorCorrection: "L" });
		expect(qr.errorCorrection).toBe("L");
	});
});

describe("QrBit Safe Generate Error Paths", () => {
	it("safeGeneratePng should throw when QR is not scannable", async () => {
		const qr = new QrBit({ text: "test" });
		const spy = vi.spyOn(QrBit, "decodeDetailed").mockResolvedValueOnce({
			valid: false,
			format: "qr",
			error: "corrupted",
		});
		await expect(qr.safeGeneratePng()).rejects.toThrow(
			"Generated QR code is not scannable: corrupted",
		);
		spy.mockRestore();
	});

	it("safeGeneratePng should throw when decoded content does not match", async () => {
		const qr = new QrBit({ text: "expected text" });
		const spy = vi.spyOn(QrBit, "decodeDetailed").mockResolvedValueOnce({
			valid: true,
			data: "different text",
			format: "qr",
		});
		await expect(qr.safeGeneratePng()).rejects.toThrow(
			"Generated QR code content does not match input text",
		);
		spy.mockRestore();
	});

	it("safeGenerateSvg should throw when QR is not scannable", async () => {
		const qr = new QrBit({ text: "test" });
		const spy = vi.spyOn(QrBit, "decodeDetailed").mockResolvedValueOnce({
			valid: false,
			format: "qr",
			error: "no qr found",
		});
		await expect(qr.safeGenerateSvg()).rejects.toThrow(
			"Generated QR code is not scannable: no qr found",
		);
		spy.mockRestore();
	});

	it("safeGenerateSvg should throw when decoded content does not match", async () => {
		const qr = new QrBit({ text: "expected text" });
		const spy = vi.spyOn(QrBit, "decodeDetailed").mockResolvedValueOnce({
			valid: true,
			data: "wrong text",
			format: "qr",
		});
		await expect(qr.safeGenerateSvg()).rejects.toThrow(
			"Generated QR code content does not match input text",
		);
		spy.mockRestore();
	});

	it("safeGeneratePng should throw with 'unknown error' when error is undefined", async () => {
		const qr = new QrBit({ text: "test" });
		const spy = vi.spyOn(QrBit, "decodeDetailed").mockResolvedValueOnce({
			valid: false,
			format: "qr",
		});
		await expect(qr.safeGeneratePng()).rejects.toThrow(
			"Generated QR code is not scannable: unknown error",
		);
		spy.mockRestore();
	});
});

describe("QrBit Validate Edge Cases", () => {
	it("should fail validation for invalid URL content", async () => {
		const text = "not a url at all";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "url" },
		});
		expect(result.valid).toBe(false);
		expect(result.error).toBeDefined();
	});

	it("should validate with content type 'any' (no extra checks)", async () => {
		const text = "anything goes";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "any" },
		});
		expect(result.valid).toBe(true);
	});

	it("should validate with content type 'text' (no extra checks)", async () => {
		const text = "plain text";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "text" },
		});
		expect(result.valid).toBe(true);
	});

	it.each([
		"javascript:alert(1)",
		"javascript://example.com/%0avoid(0)",
		"file://example.com/etc/hosts",
		"ftp://example.com/file",
	])("rejects %s when the content type is url", async (text) => {
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "url", allowedHosts: ["example.com"] },
		});
		expect(result.valid).toBe(false);
		expect(result.error).toBe("Protocol not allowed");
	});

	it("allows a protocol when the caller lists it", async () => {
		const text = "file://example.com/etc/hosts";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: {
				type: "url",
				allowedHosts: ["example.com"],
				allowedProtocols: ["FILE:"],
			},
		});
		expect(result.valid).toBe(true);
	});

	it("should validate URL without allowedHosts constraint", async () => {
		const text = "https://any-host.com/path";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "url" },
		});
		expect(result.valid).toBe(true);
	});

	it("should validate URL with port using hostname not host", async () => {
		const text = "https://example.com:8080/path";
		const qr = new QrBit({ text });
		const png = await qr.toPng();
		const result = await QrBit.validate(png, {
			content: { type: "url", allowedHosts: ["example.com"] },
		});
		expect(result.valid).toBe(true);
	});
});
