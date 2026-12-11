import { Application } from "./application"
import { Binding } from "./binding"
import { BindingObserverDelegate } from "./binding_observer"
import { EventListener } from "./event_listener"
import { nativeActionDescriptors } from "./action_descriptor"

export const prepareBinding = Symbol()
export const releasePreparedBinding = Symbol()

export class Dispatcher implements BindingObserverDelegate {
  readonly application: Application
  private eventListenerMaps: Map<EventTarget, Map<string, EventListener>>
  private started: boolean
  private preparedEventListeners?: WeakSet<EventListener>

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
    if (this.preparedEventListeners?.delete(listener) && this.started) {
      // The first observed binding determines the listener's ordinary registration order.
      listener.disconnect()
      listener.connect()
    }
    listener.bindingConnected(binding)
  }

  bindingDisconnected(binding: Binding, clearEventListeners = false) {
    this.fetchEventListenerForBinding(binding).bindingDisconnected(binding)
    if (clearEventListeners) this.clearEventListenersForBinding(binding)
  }

  [prepareBinding](binding: Binding) {
    this.fetchEventListenerForBinding(binding, true).bindingConnected(binding)
  }

  [releasePreparedBinding](binding: Binding) {
    const { eventTarget, eventName, eventOptions } = binding
    const listener = this.eventListenerMaps.get(eventTarget)?.get(this.cacheKey(eventName, eventOptions))
    if (listener) {
      listener.bindingDisconnected(binding)
      // Only remove a native listener that was installed for preparation and never used by an observed action.
      if (this.preparedEventListeners?.has(listener)) this.clearEventListenersForBinding(binding, listener)
    }
  }

  // Error handling

  handleError(error: Error, message: string, detail: object = {}) {
    this.application.handleError(error, `Error ${message}`, detail)
  }

  private clearEventListenersForBinding(binding: Binding, eventListener = this.fetchEventListenerForBinding(binding)) {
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

  private fetchEventListenerForBinding(binding: Binding, prepared = false): EventListener {
    const { eventTarget, eventName, eventOptions } = binding
    return this.fetchEventListener(eventTarget, eventName, eventOptions, prepared)
  }

  private fetchEventListener(
    eventTarget: EventTarget,
    eventName: string,
    eventOptions: AddEventListenerOptions,
    prepared: boolean
  ): EventListener {
    const eventListenerMap = this.fetchEventListenerMapForEventTarget(eventTarget)
    const cacheKey = this.cacheKey(eventName, eventOptions)
    let eventListener = eventListenerMap.get(cacheKey)
    if (!eventListener) {
      eventListener = this.createEventListener(eventTarget, eventName, eventOptions)
      eventListenerMap.set(cacheKey, eventListener)
      if (prepared) {
        this.preparedEventListeners ??= new WeakSet()
        this.preparedEventListeners.add(eventListener)
      }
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
