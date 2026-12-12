import { lowercaseASCII } from "../mutation-observers/attribute_name"
import type { Context } from "./context"
import type { Controller } from "./controller"
import type { Module } from "./module"
import type { Scope } from "./scope"
import { attributeValueContainsToken } from "./selectors"
import { tokenize } from "./string_helpers"
import { TargetScopes, type TargetOwner } from "./target_scopes"

const targetScopesByModule = new WeakMap<Module, TargetScopes>()

const observerOptions: MutationObserverInit = {
  attributes: true,
  characterData: true,
  childList: true,
  subtree: true,
}

// An empty attribute filter stops recording new changes for one target while preserving queued records.
const pausedObserverOptions: MutationObserverInit = { attributeFilter: [] }

export class ChangeObserver {
  private elementObserver?: MutationObserver
  private targetTracker?: {
    attributeName: string
    selector: string
    mutationObserver: MutationObserver
    scopes: TargetScopes
    owner: TargetOwner
    observersByName: Map<string, TargetChangeObserver>
  }

  static refreshTargetsForScope(module: Module, { element, identifier, schema }: Scope) {
    const scopes = targetScopesByModule.get(module)
    if (!scopes) return

    const selector = attributeValueContainsToken(schema.controllerAttribute, identifier)
    // Targets may have moved from a different branch or lost their target attribute.
    scopes.forEachKnownTargetInTree(element, (target, previousOwner) => {
      const scopeElement = Element.prototype.closest.call(target, selector)
      const nextObserver = scopeElement ? scopes.observersByScopeElement.get(scopeElement) : undefined
      const previousObserver = previousOwner.observer
      if (previousObserver !== nextObserver) previousObserver?.pauseTarget(target)
      nextObserver?.refreshTarget(target)
    })
  }

  constructor(private readonly context: Context) {}

  start() {
    if (hasChangeCallback(this.context.controller, "elementChanged")) {
      this.elementObserver = new MutationObserver((records) =>
        this.context.invokeControllerMethod("elementChanged", records)
      )
      this.elementObserver.observe(this.context.element, observerOptions)
    }
  }

  stop() {
    this.elementObserver?.disconnect()
    const { targetTracker } = this
    if (!targetTracker) return

    targetTracker.mutationObserver.disconnect()
    targetTracker.owner.observer = undefined
    this.targetTracker = undefined
    targetTracker.observersByName.forEach((observer) => observer.stop())

    const { module, element } = this.context
    const { observersByScopeElement } = targetTracker.scopes
    if (observersByScopeElement.get(element) === this) {
      observersByScopeElement.delete(element)
      if (!observersByScopeElement.size) targetScopesByModule.delete(module)
    }
  }

  observeTarget(element: Element, name: string) {
    const previousObserver = targetScopesByModule.get(this.context.module)?.ownersByTarget.get(element)?.observer
    if (previousObserver && previousObserver !== this) previousObserver.refreshTarget(element)

    let observer = this.targetTracker?.observersByName.get(name)
    const methodName = `${name}TargetChanged`
    if (!observer && !hasChangeCallback(this.context.controller, methodName)) return
    if (!this.context.scope.containsElement(element)) return

    if (!observer) {
      const { observersByName } = (this.targetTracker ??= this.startTrackingTargets())
      observer = new TargetChangeObserver((records) => this.context.invokeControllerMethod(methodName, records))
      observersByName.set(name, observer)
    }
    this.claimTarget(element)
    observer.observe(element)
  }

  pauseTargetIfMissing(element: Element, name: string) {
    this.observerForMissingTarget(element, name)?.pause(element)
  }

  unobserveTargetIfMissing(element: Element, name: string) {
    this.observerForMissingTarget(element, name)?.unobserve(element)
  }

  private startTrackingTargets() {
    const { module, element, identifier, schema } = this.context
    const attributeName = schema.targetAttributeForScope(identifier)
    const lowercaseName = lowercaseASCII(attributeName)
    const attributeFilter = attributeName == lowercaseName ? [attributeName] : [attributeName, lowercaseName]

    // Keep tracking targets while TargetObserver is paused during callbacks.
    const mutationObserver = new MutationObserver((records) => this.refreshTargetsForMutations(records))
    mutationObserver.observe(element, { attributeFilter, childList: true, subtree: true })

    let scopes = targetScopesByModule.get(module)
    if (!scopes) {
      scopes = new TargetScopes(ChangeObserver.mayStillTrackTarget)
      targetScopesByModule.set(module, scopes)
    }
    scopes.observersByScopeElement.set(element, this)
    return {
      attributeName,
      selector: `[${attributeName}]`,
      mutationObserver,
      scopes,
      owner: { observer: this },
      observersByName: new Map<string, TargetChangeObserver>(),
    }
  }

  private refreshTargetsForMutations(records: MutationRecord[]) {
    let lastAttributeTarget: Element | undefined
    let lastTreeRoot: Node | undefined

    // Removal and insertion of the same subtree are checked against the final DOM.
    const refreshTree = (node: Node) => {
      if (node === lastTreeRoot) return
      lastTreeRoot = node
      this.refreshTargetsInTree(node)
    }

    for (const record of records) {
      if (record.type == "attributes") {
        const element = record.target as Element
        if (element === lastAttributeTarget) continue
        lastAttributeTarget = element
        this.refreshTarget(element)
      } else {
        lastAttributeTarget = undefined
        record.removedNodes.forEach(refreshTree)
        record.addedNodes.forEach(refreshTree)
      }
    }
  }

  private refreshTargetsInTree(node: Node) {
    if (Reflect.get(Node.prototype, "nodeType", node) != Node.ELEMENT_NODE || !this.targetTracker) return

    const element = node as Element
    const { selector, scopes } = this.targetTracker
    if (scopes.ownersByTarget.has(element)) this.refreshTarget(element)
    descendantsMatching(element, selector)?.forEach((target) => {
      if (scopes.ownersByTarget.has(target)) this.refreshTarget(target)
    })
  }

  private refreshTarget(element: Element) {
    const observersByName = this.targetTracker?.observersByName
    if (!observersByName) return

    let targetNames: string[] | undefined
    let claimedTarget = false
    for (const [name, observer] of observersByName) {
      if (!observer.tracks(element)) continue

      targetNames ??= this.targetNamesInScope(element)
      if (!targetNames.includes(name)) {
        observer.pause(element)
        continue
      }

      if (!claimedTarget) this.claimTarget(element)
      observer.resume(element)
      claimedTarget = true
    }
  }

  private observerForMissingTarget(element: Element, name: string) {
    const observer = this.targetTracker?.observersByName.get(name)
    if (observer?.tracks(element) && !this.targetNamesInScope(element).includes(name)) {
      return observer
    }
  }

  private targetNamesInScope(element: Element) {
    if (!this.targetTracker || !this.context.scope.containsElement(element)) return []

    const value = Element.prototype.getAttribute.call(element, this.targetTracker.attributeName)
    return tokenize(value || "")
  }

  private claimTarget(element: Element) {
    const { targetTracker } = this
    if (!targetTracker) return

    const { scopes, owner } = targetTracker
    const previousOwner = scopes.ownersByTarget.get(element)
    if (previousOwner === owner) return

    if (!previousOwner) scopes.rememberTarget(element)
    previousOwner?.observer?.pauseTarget(element)
    scopes.ownersByTarget.set(element, owner)
  }

  private pauseTarget(element: Element) {
    this.targetTracker?.observersByName.forEach((observer) => observer.pause(element))
  }

  private static mayStillTrackTarget(changeObserver: ChangeObserver, element: Element) {
    const observersByName = changeObserver.targetTracker?.observersByName
    if (!observersByName) return false
    if (observersByName.size > TargetScopes.indexLimit) return true

    for (const observer of observersByName.values()) {
      if (observer.tracks(element)) return true
    }
    return false
  }
}

class TargetChangeObserver {
  // Keep paused elements eligible to resume until their disconnection is processed.
  private readonly targets = new WeakMap<Element, "observing" | "paused">()
  private readonly observer: MutationObserver

  constructor(callback: MutationCallback) {
    this.observer = new MutationObserver(callback)
  }

  tracks(element: Element) {
    return this.targets.has(element)
  }

  observe(element: Element) {
    if (this.targets.get(element) == "observing") return

    this.observer.observe(element, observerOptions)
    this.targets.set(element, "observing")
  }

  pause(element: Element) {
    if (this.targets.get(element) == "observing") {
      this.observer.observe(element, pausedObserverOptions)
      this.targets.set(element, "paused")
    }
  }

  resume(element: Element) {
    if (this.targets.get(element) == "paused") this.observe(element)
  }

  unobserve(element: Element) {
    this.pause(element)
    this.targets.delete(element)
  }

  stop() {
    this.observer.disconnect()
  }
}

function descendantsMatching(element: Element, selector: string): NodeListOf<Element> | undefined {
  if (Reflect.get(Element.prototype, "firstElementChild", element)) {
    return Element.prototype.querySelectorAll.call(element, selector)
  }
}

function hasChangeCallback(controller: Controller, name: string) {
  try {
    if (!(name in controller)) return false

    const visited = new Set<object>()
    for (let object = controller; object; object = Object.getPrototypeOf(object)) {
      if (visited.has(object)) return false
      visited.add(object)
      const descriptor = Object.getOwnPropertyDescriptor(object, name)
      if (descriptor) return typeof descriptor.value == "function"
    }
  } catch {
    // Some controllers restrict property inspection through a Proxy.
  }
  return false
}
