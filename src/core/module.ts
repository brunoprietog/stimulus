import { Application } from "./application"
import { Context } from "./context"
import { ControllerConstructor } from "./controller"
import { Definition, blessDefinition } from "./definition"
import { Scope } from "./scope"
import { tokenize } from "./string_helpers"
import { prepareElement } from "../mutation-observers/prepare_element"

export class Module {
  readonly application: Application
  readonly definition: Definition
  private contextsByScope: WeakMap<Scope, Context>
  private connectedContextsByElement: Map<Element, Context>

  constructor(application: Application, definition: Definition) {
    this.application = application
    this.definition = blessDefinition(definition)
    this.contextsByScope = new WeakMap()
    this.connectedContextsByElement = new Map()
  }

  get identifier(): string {
    return this.definition.identifier
  }

  get controllerConstructor(): ControllerConstructor {
    return this.definition.controllerConstructor
  }

  get contexts(): Context[] {
    return Array.from(this.connectedContextsByElement.values())
  }

  connectContextForScope(scope: Scope) {
    const existingContext = this.contextsByScope.get(scope)
    if (!existingContext || this.connectedContextsByElement.get(scope.element) !== existingContext) {
      this.prepareActionBindings(scope.element)
      const context = existingContext ?? this.fetchContextForScope(scope)
      this.connectedContextsByElement.set(scope.element, context)
      context.connect()
    }
  }

  disconnectContextForScope(scope: Scope) {
    const context = this.contextsByScope.get(scope)
    if (context) {
      this.connectedContextsByElement.delete(scope.element)
      context.disconnect()
    }
  }

  getConnectedContextForElement(element: Element): Context | undefined {
    return this.connectedContextsByElement.get(element)
  }

  private prepareActionBindings(element: Element) {
    const { element: root, router, schema } = this.application
    if (!Node.prototype.contains.call(root, element)) return

    // Action observers may run after the controller observer. Prepare the element's local bindings before
    // initialize() and connect() can dispatch events.
    const identifiers = new Set<string>()
    const selector = `[${schema.controllerAttribute}]`
    let controllerElement = Element.prototype.closest.call(element, selector)
    while (controllerElement && Node.prototype.contains.call(root, controllerElement)) {
      const attribute = Element.prototype.getAttribute.call(controllerElement, schema.controllerAttribute)
      for (const identifier of tokenize(attribute || "")) {
        // A nearer declaration owns the scope even if its controller has yet to connect.
        if (!identifiers.has(identifier)) {
          identifiers.add(identifier)
          router.getContextForElementAndIdentifier(controllerElement, identifier)?.[prepareElement](element)
        }
      }

      if (controllerElement === root) break
      const parent: Element | null = Reflect.get(Node.prototype, "parentElement", controllerElement)
      controllerElement = parent && Element.prototype.closest.call(parent, selector)
    }
  }

  private fetchContextForScope(scope: Scope): Context {
    let context = this.contextsByScope.get(scope)
    if (!context) {
      context = new Context(this, scope)
      this.contextsByScope.set(scope, context)
    }
    return context
  }
}
