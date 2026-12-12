import type { ChangeObserver } from "./change_observer"

export interface TargetOwner {
  observer?: ChangeObserver
}

interface TargetReference {
  deref(): Element | undefined
}

declare const WeakRef: new (target: Element) => TargetReference

export class TargetScopes {
  static readonly indexLimit = 8

  readonly observersByScopeElement = new Map<Element, ChangeObserver>()
  readonly ownersByTarget = new WeakMap<Element, TargetOwner>()
  private targetReferences: TargetReference[] | undefined = typeof WeakRef == "function" ? [] : undefined
  // Only try to free a slot after the index has avoided a large scan.
  private reuseOnNextAddition = false

  constructor(private readonly mayStillTrackTarget: (observer: ChangeObserver, element: Element) => boolean) {}

  rememberTarget(element: Element) {
    const { targetReferences } = this
    if (!targetReferences) return

    let index = targetReferences.length
    if (index === TargetScopes.indexLimit) {
      index = this.reuseOnNextAddition
        ? targetReferences.findIndex((reference) => this.forgetUntrackedTarget(reference))
        : -1
      this.reuseOnNextAddition = false
    }
    if (index >= 0) {
      targetReferences[index] = new WeakRef(element)
    } else {
      this.targetReferences = undefined
    }
  }

  forEachKnownTargetInTree(element: Element, visit: (target: Element, owner: TargetOwner) => void) {
    const rootOwner = this.ownersByTarget.get(element)
    if (rootOwner) visit(element, rootOwner)
    if (!Reflect.get(Element.prototype, "firstElementChild", element)) return

    const { targetReferences } = this
    let descendants: ArrayLike<Element> | undefined
    if (targetReferences?.length === TargetScopes.indexLimit) {
      const candidates: HTMLCollectionOf<Element> = Element.prototype.getElementsByTagName.call(element, "*")
      if (HTMLCollection.prototype.item.call(candidates, TargetScopes.indexLimit)) {
        this.reuseOnNextAddition = true
      } else {
        // A schema getter can move elements while targets are refreshed.
        descendants = Array.from(candidates)
      }
    }

    if (targetReferences && !descendants) {
      for (const reference of targetReferences) {
        const target = reference.deref()
        if (target && target !== element && Node.prototype.contains.call(element, target)) {
          const owner = this.ownersByTarget.get(target)
          if (owner) visit(target, owner)
        }
      }
      return
    }

    descendants ??= Element.prototype.querySelectorAll.call(element, "*")
    for (let index = 0, length = descendants.length; index < length; index++) {
      const target = descendants[index]
      const owner = this.ownersByTarget.get(target)
      if (owner) visit(target, owner)
    }
  }

  private forgetUntrackedTarget(reference: TargetReference) {
    const target = reference.deref()
    if (!target) return true
    if (this.observersByScopeElement.size > TargetScopes.indexLimit) return false

    // An earlier scope can still track a paused target.
    for (const observer of this.observersByScopeElement.values()) {
      if (this.mayStillTrackTarget(observer, target)) return false
    }
    this.ownersByTarget.delete(target)
    return true
  }
}
