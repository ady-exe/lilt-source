// Asset imports are bundled as text by esbuild (see scripts/build.mjs).
declare module '*.html' {
  const content: string;
  export default content;
}
declare module '*.css' {
  const content: string;
  export default content;
}
declare module '*.js' {
  const content: string;
  export default content;
}
declare module '*.svg' {
  const content: string;
  export default content;
}
