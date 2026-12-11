import { Application } from "./application"
import { BindingObserver } from "./binding_observer"
import { Controller } from "./controller"
import { Dispatcher, dispatchWithPendingActions } from "./dispatcher"
import { ErrorHandler, promiseForResult } from "./error_handler"
import { Module } from "./module"
import { Schema } from "./schema"
import { Scope } from "./scope"
import { connectObservedScope } from "./scope_observer"
import { ValueObserver } from "./value_observer"
import { TargetObserver, TargetObserverDelegate } from "./target_observer"
import { OutletObserver, OutletObserverDelegate } from "./outlet_observer"
import { namespaceCamelize } from "./string_helpers"

export const dispatchDuringConnection = Symbol()

export class Context implements ErrorHandler, TargetObserverDelegate, OutletObserverDelegate {
  readonly module: Module
  readonly scope: Scope
  readonly controller: Controller
  private bindingObserver: BindingObserver
  private valueObserver: ValueObserver
  private targetObserver: TargetObserver
  private outletObserver: OutletObserver
  private connectingObservedScope = false

  constructor(module: Module, scope: Scope) {
    this.module = module
    this.scope = scope
    this.controller = new module.controllerConstructor(this)
    this.bindingObserver = new BindingObserver(this, this.dispatcher)
    this.valueObserver = new ValueObserver(this, this.controller)
    this.targetObserver = new TargetObserver(this, this)
    this.outletObserver = new OutletObserver(this, this)

    try {
      const result = this.controller.initialize()
      promiseForResult(result)?.catch((error) => this.handleError(error, "initializing controller"))
      this.logDebugActivity("initialize")
    } catch (error: any) {
      this.handleError(error, "initializing controller")
    }
  }

  connect() {
    this.connectController(false)
  }

  [connectObservedScope]() {
    this.connectController(true)
  }

  private connectController(observed: boolean) {
    this.bindingObserver.start()
    this.valueObserver.start()
    this.targetObserver.start()
    this.outletObserver.start()

    try {
      const result = this.invokeConnect(observed)
      promiseForResult(result)?.catch((error) => this.handleError(error, "connecting controller"))
      this.logDebugActivity("connect")
    } catch (error: any) {
      this.handleError(error, "connecting controller")
    }
  }

  private invokeConnect(observed: boolean) {
    const previous = this.connectingObservedScope
    this.connectingObservedScope = observed
    try {
      return this.controller.connect()
    } finally {
      this.connectingObservedScope = previous
    }
  }

  [dispatchDuringConnection](target: EventTarget, event: Event) {
    if (this.connectingObservedScope && target === this.element) {
      this.dispatcher[dispatchWithPendingActions](this.element, event)
    } else {
      target.dispatchEvent(event)
    }
  }

  refresh() {
    this.outletObserver.refresh()
  }

  disconnect() {
    try {
      const result = this.controller.disconnect()
      promiseForResult(result)?.catch((error) => this.handleError(error, "disconnecting controller"))
      this.logDebugActivity("disconnect")
    } catch (error: any) {
      this.handleError(error, "disconnecting controller")
    }

    this.outletObserver.stop()
    this.targetObserver.stop()
    this.valueObserver.stop()
    this.bindingObserver.stop()
  }

  get application(): Application {
    return this.module.application
  }

  get identifier(): string {
    return this.module.identifier
  }

  get schema(): Schema {
    return this.application.schema
  }

  get dispatcher(): Dispatcher {
    return this.application.dispatcher
  }

  get element(): Element {
    return this.scope.element
  }

  get parentElement(): Element | null {
    return this.element.parentElement
  }

  // Error handling

  handleError(error: Error, message: string, detail: object = {}) {
    const { identifier, controller, element } = this
    detail = Object.assign({ identifier, controller, element }, detail)
    this.application.handleError(error, `Error ${message}`, detail)
  }

  // Debug logging

  logDebugActivity = (functionName: string, detail: object = {}): void => {
    const { identifier, controller, element } = this
    detail = Object.assign({ identifier, controller, element }, detail)
    this.application.logDebugActivity(this.identifier, functionName, detail)
  }

  // Target observer delegate

  targetConnected(element: Element, name: string) {
    this.invokeControllerMethod(`${name}TargetConnected`, element)
  }

  targetDisconnected(element: Element, name: string) {
    this.invokeControllerMethod(`${name}TargetDisconnected`, element)
  }

  // Outlet observer delegate

  outletConnected(outlet: Controller, element: Element, name: string) {
    this.invokeControllerMethod(`${namespaceCamelize(name)}OutletConnected`, outlet, element)
  }

  outletDisconnected(outlet: Controller, element: Element, name: string) {
    this.invokeControllerMethod(`${namespaceCamelize(name)}OutletDisconnected`, outlet, element)
  }

  // Private

  invokeControllerMethod(methodName: string, ...args: any[]) {
    const controller: any = this.controller

    try {
      const method = controller[methodName]
      if (typeof method == "function") {
        const result = Reflect.apply(method, controller, args)
        promiseForResult(result)?.catch((error) => this.handleError(error, `invoking "${methodName}"`))
      }
    } catch (error: any) {
      this.handleError(error, `invoking "${methodName}"`)
    }
  }
}
