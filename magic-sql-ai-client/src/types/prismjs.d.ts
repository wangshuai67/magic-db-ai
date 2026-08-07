declare module 'prismjs' {
  export interface Grammar {
    [token: string]: unknown
  }

  export interface PrismApi {
    languages: {
      json: Grammar
    }
    highlight(text: string, grammar: Grammar, language: string): string
  }

  const Prism: PrismApi
  export default Prism
}
