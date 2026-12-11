import { Token, TokenListObserver, TokenListObserverDelegate } from "./token_list_observer"
import { prepareElement } from "./prepare_element"

export interface ValueListObserverDelegate<T> {
  parseValueForToken(token: Token): T | undefined
  elementMatchedValue(element: Element, value: T): void
  elementUnmatchedValue(element: Element, value: T): void
}

interface ParseResult<T> {
  value?: T
  error?: Error
}

export class ValueListObserver<T> implements TokenListObserverDelegate {
  private tokenListObserver: TokenListObserver
  private delegate: ValueListObserverDelegate<T>
  private parseResultsByToken: WeakMap<Token, ParseResult<T>>
  private valuesByTokenByElement: WeakMap<Element, Map<Token, T>>

  constructor(element: Element, attributeName: string, delegate: ValueListObserverDelegate<T>) {
    this.tokenListObserver = new TokenListObserver(element, attributeName, this)
    this.delegate = delegate
    this.parseResultsByToken = new WeakMap()
    this.valuesByTokenByElement = new WeakMap()
  }

  get started(): boolean {
    return this.tokenListObserver.started
  }

  start() {
    this.tokenListObserver.start()
  }

  stop() {
    this.tokenListObserver.stop()
  }

  refresh() {
    this.tokenListObserver.refresh()
  }

  [prepareElement](
    element: Element,
    include: (value: T) => boolean,
    match: (value: T) => void,
    release: (value: T) => void
  ) {
    this.tokenListObserver[prepareElement](
      element,
      (token) => {
        const { value } = this.fetchParseResultForToken(token)
        return value != null && include(value)
      },
      (token) => {
        const value = this.recordValueForToken(token)
        if (value) match(value)
      },
      (token) => {
        const value = this.removeValueForToken(token)
        if (value) release(value)
      }
    )
  }

  get element(): Element {
    return this.tokenListObserver.element
  }

  get attributeName(): string {
    return this.tokenListObserver.attributeName
  }

  tokenMatched(token: Token) {
    const value = this.recordValueForToken(token)
    if (value) this.delegate.elementMatchedValue(token.element, value)
  }

  tokenUnmatched(token: Token) {
    const value = this.removeValueForToken(token)
    if (value) this.delegate.elementUnmatchedValue(token.element, value)
  }

  private recordValueForToken(token: Token) {
    const { value } = this.fetchParseResultForToken(token)
    if (value) this.fetchValuesByTokenForElement(token.element).set(token, value)
    return value
  }

  private removeValueForToken(token: Token) {
    const { value } = this.fetchParseResultForToken(token)
    if (value) this.fetchValuesByTokenForElement(token.element).delete(token)
    return value
  }

  private fetchParseResultForToken(token: Token) {
    let parseResult = this.parseResultsByToken.get(token)
    if (!parseResult) {
      parseResult = this.parseToken(token)
      this.parseResultsByToken.set(token, parseResult)
    }
    return parseResult
  }

  private fetchValuesByTokenForElement(element: Element) {
    let valuesByToken = this.valuesByTokenByElement.get(element)
    if (!valuesByToken) {
      valuesByToken = new Map()
      this.valuesByTokenByElement.set(element, valuesByToken)
    }
    return valuesByToken
  }

  private parseToken(token: Token): ParseResult<T> {
    try {
      const value = this.delegate.parseValueForToken(token)
      return { value }
    } catch (error: any) {
      return { error }
    }
  }
}
