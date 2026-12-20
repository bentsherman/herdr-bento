// Tree-sitter languages for diff highlighting when no installed Zed extension provides them.
// Grammar and query revisions follow Zed: its built-in languages (crates/grammars at ZED) and the
// extensions it would install. `suffixes` match a file name exactly or after a dot, as in Zed.
const ZED = "ea378e1a69fad0984c8507b5dfa1f3e126348d6c";
const zedQueries = lang => ({ repo: "zed-industries/zed", rev: ZED, path: `crates/grammars/src/${lang}/highlights.scm` });
const gh = (repo, rev, path) => ({ repo, rev, ...(path ? { path } : {}) });

export const LANGUAGES = [
  { name: "nextflow", suffixes: ["nf", "nf.test", "config"],
    grammar: gh("nextflow-io/tree-sitter-nextflow", "27555a539f318333fc39785fc82730b207314c9c"),
    queries: gh("nextflow-io/zed-nextflow", "bd8209b0bd7dda54311e776e51637f47d3c8def5", "languages/nextflow/highlights.scm") },
  { name: "groovy", suffixes: ["groovy", "gradle", "Jenkinsfile"],
    grammar: gh("murtaza64/tree-sitter-groovy", "86911590a8e46d71301c66468e5620d9faa5b6af"),
    queries: gh("valentinegb/zed-groovy", "63ff013c95dd653fa86640d77dc9e0f01b379b7a", "languages/groovy/highlights.scm") },
  { name: "java", suffixes: ["java"],
    grammar: gh("tree-sitter/tree-sitter-java", "94703d5a6bed02b98e438d7cad1136c01a60ba2c"),
    queries: gh("zed-extensions/java", "e7a8e30f4545f6039967555574ea12d3fa39ca29", "languages/java/highlights.scm") },
  { name: "python", suffixes: ["py", "pyi"],
    grammar: gh("tree-sitter/tree-sitter-python", "293fdc02038ee2bf0e2e206711b69c90ac0d413f"), queries: zedQueries("python") },
  { name: "bash", suffixes: ["sh", "bash", "zsh", "bashrc", "zshrc", "envrc", "bats"],
    grammar: gh("tree-sitter/tree-sitter-bash", "a06c2e4415e9bc0346c6b86d401879ffb44058f7"), queries: zedQueries("bash") },
  { name: "yaml", suffixes: ["yml", "yaml"],
    grammar: gh("tree-sitter-grammars/tree-sitter-yaml", "7708026449bed86239b1cd5bce6e3c34dbca6415"), queries: zedQueries("yaml") },
  { name: "json", suffixes: ["json"],
    grammar: gh("tree-sitter/tree-sitter-json", "ee35a6ebefcef0c5c416c0d1ccec7370cfca5a24"), queries: zedQueries("json") },
  { name: "markdown", suffixes: ["md", "markdown"],
    grammar: gh("zed-industries/tree-sitter-markdown", "b596e737286780d7bfa9fcddceaeeb754574b352", "tree-sitter-markdown"), queries: zedQueries("markdown") },
  { name: "typescript", suffixes: ["ts", "cts", "mts"],
    grammar: gh("zed-industries/tree-sitter-typescript", "e2c53597d6a5d9cf7bbe8dccde576fe1e46c5899", "typescript"), queries: zedQueries("typescript") },
  // Zed reads JavaScript with the TSX grammar.
  { name: "tsx", suffixes: ["tsx", "js", "jsx", "mjs", "cjs"],
    grammar: gh("zed-industries/tree-sitter-typescript", "e2c53597d6a5d9cf7bbe8dccde576fe1e46c5899", "tsx"), queries: zedQueries("javascript") },
  { name: "rust", suffixes: ["rs"],
    grammar: gh("tree-sitter/tree-sitter-rust", "77a3747266f4d621d0757825e6b11edcbf991ca5"), queries: zedQueries("rust") },
  { name: "c", suffixes: ["c"],
    grammar: gh("tree-sitter/tree-sitter-c", "7fa1be1b694b6e763686793d97da01f36a0e5c12"), queries: zedQueries("c") },
  { name: "css", suffixes: ["css"],
    grammar: gh("tree-sitter/tree-sitter-css", "c0d581e32d183a536731ed6c3a72758b27e20411"), queries: zedQueries("css") },
];
