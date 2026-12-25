// Reads the text of one PDF. It runs as a thread of its own, so that the server can stop it.
import { parentPort, workerData } from "node:worker_threads";
import { getDocumentProxy } from "unpdf";

const readPageText = async (pdf, pageNumber) => {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items
    .filter((item) => typeof item.str === "string")
    .map((item) => `${item.str}${item.hasEOL ? "\n" : ""}`)
    .join("");
};

const readText = async ({ bytes, mostPages, mostCharacters }) => {
  // pdf.js warns with words of the file, and what a thread prints reaches the server log.
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
  const pageCount = Math.min(pdf.numPages, mostPages);
  const pageTexts = [];
  let heldCharacters = 0;
  for (let page = 1; page <= pageCount && heldCharacters < mostCharacters; page++) {
    const pageText = await readPageText(pdf, page);
    pageTexts.push(pageText);
    heldCharacters += pageText.length;
  }
  return pageTexts.join("\n").slice(0, mostCharacters);
};

try {
  const text = await readText(workerData);
  parentPort.postMessage({ text });
} catch (error) {
  // The name only: a message of pdf.js can hold words of the file.
  parentPort.postMessage({ errorName: error?.name ?? "Error" });
}
