import { createVisitor } from "./browser.ts";

const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const visitor = createVisitor({});
const picture = await visitor.convert(DOT, "image/png");
await visitor.close();
console.log(picture ? "The preview browser works." : "The preview browser does not start.");
process.exit(picture ? 0 : 1);
