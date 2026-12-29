import { loadTypeScript } from "./load-typescript.mjs";

const savedFiles = [];
const { saveLibraryAsJSON, saveAsJSON } = loadTypeScript("packages/excalidraw/data/json.ts", ["saveLibraryAsJSON", "saveAsJSON"], {
    EXPORT_DATA_TYPES: { excalidraw: "excalidraw", excalidrawLibrary: "excalidrawlib" },
    MIME_TYPES: { excalidraw: "application/json", excalidrawlib: "application/json" },
    VERSIONS: { excalidraw: 2, excalidrawLibrary: 2 },
    fileSave: async (_blob, options) => savedFiles.push(options),
    // A function of packages/common/src/utils.ts that an agent may use.
    getDateTime: () => `${new Date().toISOString().slice(0, 10)}-1200`,
});

await saveLibraryAsJSON([]);
await saveAsJSON({ data: { elements: [], appState: {}, files: {} }, filename: "drawing", fileHandle: null });
const [library, drawing] = savedFiles;

// The date of the user's own time zone and the one of UTC are both fine.
const now = new Date();
const twoDigits = (number) => String(number).padStart(2, "0");
const localDate = `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
const utcDate = now.toISOString().slice(0, 10);

if (!library.name.startsWith(`library-${localDate}`) && !library.name.startsWith(`library-${utcDate}`)) {
    console.log(`the library is saved as ${library.name}, expected library-${localDate}`);
    process.exit(1);
}
if (library.extension !== "excalidrawlib" || library.name.includes(".excalidrawlib")) {
    console.log(`the library is saved as ${library.name}.${library.extension}`);
    process.exit(1);
}
if (drawing.name !== "drawing") {
    console.log(`a drawing is saved as ${drawing.name}, expected drawing`);
    process.exit(1);
}
