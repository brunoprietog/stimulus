import { Action } from "./action"
import { Binding } from "./binding"
import { Context } from "./context"
import { prepareBinding, releasePreparedBinding } from "./dispatcher"
import { ErrorHandler } from "./error_handler"
import { Schema } from "./schema"
import { Token, ValueListObserver, ValueListObserverDelegate } from "../mutation-observers"
import { prepareElement } from "../mutation-observers/prepare_element"

export interface BindingObserverDelegate extends ErrorHandler {
  bindingConnected(binding: Binding): void
  bindingDisconnected(binding: Binding, clearEventListeners?: boolean): void
  [prepareBinding](binding: Binding): void
  [releasePreparedBinding](binding: Binding): void
}

export class BindingObserver implements ValueListObserverDelegate<Action> {
  readonly context: Context
  private delegate: BindingObserverDelegate
  private valueListObserver?: ValueListObserver<Action>
  private bindingsByAction: Map<Action, Binding>

  constructor(context: Context, delegate: BindingObserverDelegate) {
    this.context = context
    this.delegate = delegate
    this.bindingsByAction = new Map()
  }

  start() {
    if (!this.valueListObserver) {
      this.valueListObserver = new ValueListObserver(this.element, this.actionAttribute, this)
      this.valueListObserver.start()
    }
  }

  stop() {
    if (this.valueListObserver) {
      this.valueListObserver.stop()
      delete this.valueListObserver
      this.disconnectAllActions()
    }
  }

  [prepareElement](element: Element) {
    // Global listeners can be shared by other elements. Native once listeners can be consumed even if a
    // controller added during initialization changes which scope owns the action.
    if (typeof element.addEventListener != "function" || typeof element.removeEventListener != "function") return

    this.valueListObserver?.[prepareElement](
      element,
      (action) => action.eventTarget === element && !action.eventOptions.once,
      (action) => this.connectAction(action, true),
      (action) => this.disconnectAction(action, true)
    )
  }

  get element() {
    return this.context.element
  }

  get identifier() {
    return this.context.identifier
  }

  get actionAttribute() {
    return this.schema.actionAttribute
  }

  get schema(): Schema {
    return this.context.schema
  }

  get bindings(): Binding[] {
    return Array.from(this.bindingsByAction.values())
  }

  private connectAction(action: Action, prepared = false) {
    const binding = new Binding(this.context, action)
    this.bindingsByAction.set(action, binding)
    if (prepared) this.delegate[prepareBinding](binding)
    else this.delegate.bindingConnected(binding)
  }

  private disconnectAction(action: Action, prepared = false) {
    const binding = this.bindingsByAction.get(action)
    if (binding) {
      this.bindingsByAction.delete(action)
      // Clear the dispatcher's cached event listener when the action's element
      // has left the document. Keeping the cache for connected elements
      // preserves { once: true } firing history across action attribute
      // updates, but caching listeners for removed elements would retain the
      // element (and everything it references) for the application's lifetime.
      if (prepared) this.delegate[releasePreparedBinding](binding)
      else this.delegate.bindingDisconnected(binding, !action.element.isConnected)
    }
  }

  private disconnectAllActions() {
    this.bindings.forEach((binding) => this.delegate.bindingDisconnected(binding, true))
    this.bindingsByAction.clear()
  }

  // Value observer delegate

  parseValueForToken(token: Token): Action | undefined {
    const action = Action.forToken(token, this.schema)
    if (action.identifier == this.identifier) {
      return action
    }
  }

  elementMatchedValue(element: Element, action: Action) {
    this.connectAction(action)
  }

  elementUnmatchedValue(element: Element, action: Action) {
    this.disconnectAction(action)
  }
}
