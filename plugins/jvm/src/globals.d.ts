declare module '*.css?raw' {
  const content: string
  export default content
}
declare module '@enest/plugin-kit/icons' {
  export function pkIcon(name: string, size?: number): string
}
