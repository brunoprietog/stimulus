import { AttributeObserver, AttributeObserverDelegate } from "./attribute_observer"
import { Multimap } from "../multimap"
import { prepareElement } from "./prepare_element"

export interface Token {
  element: Element
  attributeName: string
  index: number
  content: string
}

export interface TokenListObserverDelegate {
  tokenMatched(token: Token): void
  tokenUnmatched(token: Token): void
}

interface PreparedTokens {
  unmatched: Token[]
  releaseMatched: () => void
}

export class TokenListObserver implements AttributeObserverDelegate {
  private attributeObserver: AttributeObserver
  private delegate: TokenListObserverDelegate
  private tokensByElement: Multimap<Element, Token>
  private preparedTokensByElement?: WeakMap<Element, PreparedTokens>

  constructor(element: Element, attributeName: string, delegate: TokenListObserverDelegate) {
    this.attributeObserver = new AttributeObserver(element, attributeName, this)
    this.delegate = delegate
    this.tokensByElement = new Multimap()
  }

  get started(): boolean {
    return this.attributeObserver.started
  }

  start() {
    this.attributeObserver.start()
  }

  pause(callback: () => void) {
    this.attributeObserver.pause(callback)
  }

  stop() {
    this.attributeObserver.stop()
  }

  refresh() {
    this.attributeObserver.refresh()
  }

  [prepareElement](
    element: Element,
    include: (token: Token) => boolean,
    match: (token: Token) => void,
    release: (token: Token) => void
  ) {
    if (!this.started || !Node.prototype.contains.call(this.element, element)) return

    this.restorePreparedTokens(element)
    const previous = this.tokensByElement.getValuesForKey(element)
    const current = this.readTokensForElement(element)
    const unmatched = previous.filter((token) => !tokensAreEqual(token, current[token.index]) && include(token))
    const matched = current.filter((token) => !tokensAreEqual(previous[token.index], token) && include(token))
    if (!unmatched.length && !matched.length) return

    const prepared = { unmatched, releaseMatched: () => matched.forEach(release) }
    this.preparedTokensByElement ??= new WeakMap()
    this.preparedTokensByElement.set(element, prepared)
    // The ordinary observer reconciles all tokens in its original order. If the element disappears before it
    // can be observed, release the prepared tokens at the next microtask instead.
    queueMicrotask(() => {
      if (this.preparedTokensByElement?.get(element) === prepared) this.restorePreparedTokens(element)
    })
    unmatched.forEach((token) => this.delegate.tokenUnmatched(token))
    matched.forEach(match)
  }

  get element(): Element {
    return this.attributeObserver.element
  }

  get attributeName(): string {
    return this.attributeObserver.attributeName
  }

  // Attribute observer delegate

  elementMatchedAttribute(element: Element) {
    this.restorePreparedTokens(element)
    this.tokensMatched(this.readTokensForElement(element))
  }

  elementAttributeValueChanged(element: Element) {
    this.restorePreparedTokens(element)
    const [unmatchedTokens, matchedTokens] = this.refreshTokensForElement(element)
    this.tokensUnmatched(unmatchedTokens)
    this.tokensMatched(matchedTokens)
  }

  elementUnmatchedAttribute(element: Element) {
    this.restorePreparedTokens(element)
    this.tokensUnmatched(this.tokensByElement.getValuesForKey(element))
  }

  private restorePreparedTokens(element: Element) {
    const prepared = this.preparedTokensByElement?.get(element)
    if (prepared) {
      this.preparedTokensByElement?.delete(element)
      if (this.started) prepared.unmatched.forEach((token) => this.delegate.tokenMatched(token))
      prepared.releaseMatched()
    }
  }

  private tokensMatched(tokens: Token[]) {
    tokens.forEach((token) => this.tokenMatched(token))
  }

  private tokensUnmatched(tokens: Token[]) {
    tokens.forEach((token) => this.tokenUnmatched(token))
  }

  private tokenMatched(token: Token) {
    this.delegate.tokenMatched(token)
    this.tokensByElement.add(token.element, token)
  }

  private tokenUnmatched(token: Token) {
    this.delegate.tokenUnmatched(token)
    this.tokensByElement.delete(token.element, token)
  }

  private refreshTokensForElement(element: Element): [Token[], Token[]] {
    const previousTokens = this.tokensByElement.getValuesForKey(element)
    const currentTokens = this.readTokensForElement(element)
    const firstDifferingIndex = zip(previousTokens, currentTokens).findIndex(
      ([previousToken, currentToken]) => !tokensAreEqual(previousToken, currentToken)
    )

    if (firstDifferingIndex == -1) {
      return [[], []]
    } else {
      return [previousTokens.slice(firstDifferingIndex), currentTokens.slice(firstDifferingIndex)]
    }
  }

  private readTokensForElement(element: Element): Token[] {
    const attributeName = this.attributeName
    const tokenString = Element.prototype.getAttribute.call(element, attributeName)
    return tokenString ? parseTokenString(tokenString, element, attributeName) : []
  }
}

function parseTokenString(tokenString: string, element: Element, attributeName: string): Token[] {
  return tokenString
    .trim()
    .split(/\s+/)
    .filter((content) => content.length)
    .map((content, index) => ({ element, attributeName, content, index }))
}

function zip<L, R>(left: L[], right: R[]): [L | undefined, R | undefined][] {
  const length = Math.max(left.length, right.length)
  return Array.from({ length }, (_, index) => [left[index], right[index]] as [L, R])
}

function tokensAreEqual(left?: Token, right?: Token) {
  return left && right && left.index == right.index && left.content == right.content
}
