export function displayWorkingDirectory(
  workingDirectory: string | undefined,
): string {
  if (!workingDirectory) return "—";

  return workingDirectory
    .replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")
    .replace(/^\/root(?=\/|$)/, "~")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");
}
