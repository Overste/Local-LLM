// The languages and programs that the page finds by their ordinary name. A language with a name of its
// own in the config has "language": see language-packs.ts. Another one is a package of Debian trixie.
// The end-to-end job in ci.yml checks that Debian has each package.

/**
 * @typedef {{ name: string, language?: string, packageName?: string, otherNames?: string[] }} Program
 * @type {Program[]}
 */
export const PROGRAMS = [
    { name: "Ada", packageName: "gnat" },
    { name: "C/C++", language: "cpp", otherNames: ["cpp", "gcc", "g++", "make", "cmake"] },
    { name: "Clojure", packageName: "clojure" },
    { name: "Common Lisp", packageName: "sbcl" },
    { name: "Crystal", packageName: "crystal" },
    { name: "D", packageName: "ldc", otherNames: ["dlang"] },
    { name: "Elixir", language: "elixir" },
    { name: "Erlang", packageName: "erlang-nox" },
    { name: "FFmpeg", packageName: "ffmpeg" },
    { name: "Fortran", packageName: "gfortran" },
    { name: "Go", language: "go", otherNames: ["golang"] },
    { name: "Graphviz", packageName: "graphviz" },
    { name: "Groovy", packageName: "groovy" },
    { name: "Haskell", packageName: "ghc" },
    { name: "ImageMagick", packageName: "imagemagick" },
    { name: "Java", language: "java", otherNames: ["jdk", "maven"] },
    { name: "jq", packageName: "jq" },
    { name: "Julia", packageName: "julia" },
    { name: "Kotlin", packageName: "kotlin" },
    { name: "LaTeX", packageName: "texlive-latex-base" },
    { name: "Lua", packageName: "lua5.4" },
    { name: "Nim", packageName: "nim" },
    { name: "OCaml", packageName: "ocaml" },
    { name: "Octave", packageName: "octave", otherNames: ["matlab"] },
    { name: "Pandoc", packageName: "pandoc" },
    { name: "Pascal", packageName: "fp-compiler" },
    { name: "Prolog", packageName: "swi-prolog-nox" },
    { name: "Protocol Buffers", packageName: "protobuf-compiler", otherNames: ["protoc"] },
    { name: "R", packageName: "r-base-core" },
    { name: "Racket", packageName: "racket" },
    { name: "Ruby", language: "ruby" },
    { name: "Rust", language: "rust", otherNames: ["cargo"] },
    { name: "Scala", packageName: "scala" },
    { name: "Scheme", packageName: "guile-3.0" },
    { name: "ShellCheck", packageName: "shellcheck" },
    { name: "SQLite", packageName: "sqlite3" },
    { name: "Swift", packageName: "swiftlang" },
    { name: "Tcl", packageName: "tcl" },
    { name: "Zig", packageName: "zig" },
];

// What the image always holds: see opencode/Dockerfile.
export const ALWAYS_PRESENT = [
    { name: "Node", otherNames: ["javascript", "typescript", "npm"] },
    { name: "PHP" },
    { name: "Python" },
];

// Languages that people look for, but that Debian does not have.
export const NOT_IN_DEBIAN = [
    { name: "C#", otherNames: ["csharp", "dotnet", ".net", "f#"] },
    { name: "Dart", otherNames: ["flutter"] },
];
