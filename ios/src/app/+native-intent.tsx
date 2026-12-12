/**
 * The share extension opens dabloons with `dabloons://dataUrl=<key>#media`.
 * That is not a screen: the router stays where it is, and `<ShareIntake>`
 * reads the shared files and moves to the AI tab itself. Every other link
 * goes where it says.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return path.includes('dataUrl=') ? null : path;
}
