import { Action } from "./action"
import { Application } from "./application"
import { Binding } from "./binding"
import { BindingObserverDelegate } from "./binding_observer"
import { Context } from "./context"
import { EventListener } from "./event_listener"
import { nativeActionDescriptors } from "./action_descriptor"
import { attributeValueContainsToken } from "./selectors"
import { tokenize } from "./string_helpers"

export const withConnectionActions = Symbol()

interface ConnectionListener {
  bindings: Set<Binding>
  temporaryOnly: boolean
}

export class Dispatcher implements BindingObserverDelegate {
  readonly application: Application
  private eventListenerMaps: Map<EventTarget, Map<string, EventListener>>
  private started: boolean
  private connectionListeners = new WeakMap<EventListener, ConnectionListener>()

  constructor(application: Application) {
    this.application = application
    this.eventListenerMaps = new Map()
    this.started = false
  }

  start() {
    if (!this.started) {
      this.started = true
      this.eventListeners.forEach((eventListener) => eventListener.connect())
    }
  }

  stop() {
    if (this.started) {
      this.started = false
      this.eventListeners.forEach((eventListener) => eventListener.disconnect())
    }
  }

  get eventListeners(): EventListener[] {
    return Array.from(this.eventListenerMaps.values()).reduce(
      (listeners, map) => listeners.concat(Array.from(map.values())),
      [] as EventListener[]
    )
  }

  // Binding observer delegate

  bindingConnected(binding: Binding) {
    const listener = this.fetchEventListenerForBinding(binding)
    const connection = this.connectionListeners.get(listener)
    if (connection) {
      if (connection.temporaryOnly && this.started) {
        // Take the place in the native listener order at which ordinary observation would register this listener.
        listener.disconnect()
        listener.connect()
      }
      connection.temporaryOnly = false
    }
    listener.bindingConnected(binding)
  }

  bindingDisconnected(binding: Binding, clearEventListeners = false) {
    const listener = this.fetchEventListenerForBinding(binding)
    listener.bindingDisconnected(binding)
    if (clearEventListeners) {
      const connection = this.connectionListeners.get(listener)
      if (connection && listener.bindings.every((binding) => connection.bindings.has(binding))) {
        connection.temporaryOnly = true
      }
      this.clearEventListenersForBinding(binding, listener)
    }
  }

  [withConnectionActions]<T>(element: Element, connect: () => T): T {
    const { actionAttribute, controllerAttribute } = this.application.schema
    const descriptors = Element.prototype.getAttribute.call(element, actionAttribute)
    if (!descriptors) return connect()

    const eventListeners = this.eventListenerMaps.get(element)
    const observedContexts = new Set<Context>()
    for (const listener of eventListeners?.values() || []) {
      for (const binding of listener.bindings) observedContexts.add(binding.context)
    }

    // The scope observer can call connect before an ancestor observes the new element's actions. Lend only
    // local bindings during that callback so the observers can finish in their usual order.
    const temporary: [Binding, EventListener, ConnectionListener][] = []
    try {
      for (const [index, content] of tokenize(descriptors).entries()) {
        const action = parseAction(element, actionAttribute, index, content, this.application)
        if (!action || action.eventTarget !== element || action.eventOptions.once) continue

        const selector = attributeValueContainsToken(controllerAttribute, CSS.escape(action.identifier))
        const receiver = Element.prototype.closest.call(element, selector)
        if (!receiver || receiver === element || !Node.prototype.contains.call(this.application.element, receiver)) {
          continue
        }

        const context = this.application.router.getContextForElementAndIdentifier(receiver, action.identifier)
        if (!context || observedContexts.has(context)) continue

        const key = this.cacheKey(action.eventName, action.eventOptions)
        const existing = this.eventListenerMaps.get(element)?.get(key)
        const listener = existing ?? this.createConnectionListener(element, action)
        if (!listener) continue
        if (!existing) this.fetchEventListenerMapForEventTarget(element).set(key, listener)
        let connection = this.connectionListeners.get(listener)
        if (!connection) {
          connection = { bindings: new Set(), temporaryOnly: !existing }
          this.connectionListeners.set(listener, connection)
        }
        const binding = new ConnectionBinding(context, action)
        connection.bindings.add(binding)
        listener.bindingConnected(binding)
        temporary.push([binding, listener, connection])
      }
      return connect()
    } finally {
      for (const [binding, listener, connection] of temporary) {
        listener.bindingDisconnected(binding)
        connection.bindings.delete(binding)
        if (!connection.bindings.size) {
          this.connectionListeners.delete(listener)
          if (connection.temporaryOnly) this.clearEventListenersForBinding(binding, listener)
        }
      }
    }
  }

  // Error handling

  handleError(error: Error, message: string, detail: object = {}) {
    this.application.handleError(error, `Error ${message}`, detail)
  }

  private clearEventListenersForBinding(binding: Binding, eventListener: EventListener) {
    if (!eventListener.hasBindings()) {
      eventListener.disconnect()
      this.removeMappedEventListenerFor(binding)
    }
  }

  private removeMappedEventListenerFor(binding: Binding) {
    const { eventTarget, eventName, eventOptions } = binding
    const eventListenerMap = this.fetchEventListenerMapForEventTarget(eventTarget)
    const cacheKey = this.cacheKey(eventName, eventOptions)

    eventListenerMap.delete(cacheKey)
    if (eventListenerMap.size == 0) this.eventListenerMaps.delete(eventTarget)
  }

  private fetchEventListenerForBinding(binding: Binding): EventListener {
    const { eventTarget, eventName, eventOptions } = binding
    return this.fetchEventListener(eventTarget, eventName, eventOptions)
  }

  private fetchEventListener(
    eventTarget: EventTarget,
    eventName: string,
    eventOptions: AddEventListenerOptions
  ): EventListener {
    const eventListenerMap = this.fetchEventListenerMapForEventTarget(eventTarget)
    const cacheKey = this.cacheKey(eventName, eventOptions)
    let eventListener = eventListenerMap.get(cacheKey)
    if (!eventListener) {
      eventListener = this.createEventListener(eventTarget, eventName, eventOptions)
      eventListenerMap.set(cacheKey, eventListener)
    }
    return eventListener
  }

  private createEventListener(
    eventTarget: EventTarget,
    eventName: string,
    eventOptions: AddEventListenerOptions
  ): EventListener {
    const eventListener = new EventListener(eventTarget, eventName, eventOptions)
    if (this.started) {
      eventListener.connect()
    }
    return eventListener
  }

  private fetchEventListenerMapForEventTarget(eventTarget: EventTarget): Map<string, EventListener> {
    let eventListenerMap = this.eventListenerMaps.get(eventTarget)
    if (!eventListenerMap) {
      eventListenerMap = new Map()
      this.eventListenerMaps.set(eventTarget, eventListenerMap)
    }
    return eventListenerMap
  }

  private createConnectionListener(element: Element, action: Action) {
    try {
      if (typeof element.addEventListener == "function" && typeof element.removeEventListener == "function") {
        return this.createEventListener(element, action.eventName, action.eventOptions)
      }
    } catch {
      // Leave listener registration errors to the ordinary observer.
    }
  }

  private cacheKey(eventName: string, eventOptions: any): string {
    // Include the length so colons in the event name cannot be mistaken for option separators.
    const parts = [eventName.length, eventName]
    // A once listener is removed after its first call, so it must not be shared with other options
    const keys = eventOptions.once ? Object.keys(eventOptions).sort() : nativeActionDescriptors

    keys
      .filter((key) => key in eventOptions)
      .forEach((key) => {
        parts.push(`${eventOptions[key] ? "" : "!"}${key}`)
      })
    return parts.join(":")
  }
}

class ConnectionBinding extends Binding {
  handleEvent(event: Event) {
    const { application, element, identifier } = this.context
    if (application.router.getContextForElementAndIdentifier(element, identifier) === this.context) {
      super.handleEvent(event)
    }
  }
}

function parseAction(
  element: Element,
  attributeName: string,
  index: number,
  content: string,
  application: Application
) {
  try {
    return Action.forToken({ element, attributeName, index, content }, application.schema)
  } catch {
    // An invalid descriptor cannot be matched by the action observer either.
  }
}
