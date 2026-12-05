export {}

// Custom properties (`--name`) in a `style` object.
declare module 'react' {
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined
  }
}
