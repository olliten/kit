export interface ScaffoldFile {
  readonly path: string;
  readonly text: string;
}

export function initScaffold(
  appName: string,
  existingPaths: readonly string[],
): readonly ScaffoldFile[] {
  const existing = new Set(existingPaths);
  const name = appName.trim() === "" ? "app" : appName.trim();
  const candidates: readonly ScaffoldFile[] = [
    {
      path: "kit/config.md",
      text: [
        `# Kit configuration — ${name}`,
        "",
        "```yaml",
        `app: ${name}`,
        "roots:",
        "  spec: spec/",
        "  oracle: oracle/",
        "  src: src/",
        "terms: spec/terms.md",
        'claim-separator: "·"',
        "cohesion:",
        "  importGroups: true",
        "  internalIslands: true",
        "  narrow: true",
        "  singleTopic: true",
        "compositions:",
        "  mode: strict",
        "```",
        "",
      ].join("\n"),
    },
    {
      path: "spec/terms.md",
      text: "# Terms\n",
    },
    {
      path: "kit/debt/legacy/.scopes",
      text: "[]\n",
    },
  ];
  return candidates.filter((file) => !existing.has(file.path));
}
