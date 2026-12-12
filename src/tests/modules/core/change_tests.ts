import type { Context } from "../../../core/context"
import { Controller } from "../../../core/controller"
import { ControllerTestCase } from "../../cases/controller_test_case"
import { ChangeController } from "../../controllers/change_controller"

class TargetOnlyChangeController extends Controller {
  static targets = ["item"]

  records: MutationRecord[] = []

  itemTargetConnected(element: Element) {
    element.setAttribute("data-from-connected", "")
    if (element.id === "remove-on-connect") element.remove()
  }

  itemTargetChanged(records: MutationRecord[]) {
    this.records.push(...records)
  }
}

export default class ChangeTests extends ControllerTestCase(ChangeController) {
  fixtureHTML = `
    <div data-controller="${this.identifier}" id="root">
      <div data-${this.identifier}-target="item" id="item1"></div>
      <div data-${this.identifier}-target="item" id="item2"></div>
      <div data-${this.identifier}-target="other" id="other1"></div>
    </div>
  `

  async "test elementChanged receives MutationRecords when an attribute changes"() {
    await this.setAttribute("#root", "title", "changed")

    this.assert.equal(this.controller.elementMutations.length, 1)
    const [mutation] = this.controller.elementMutations[0]
    this.assert.ok(mutation instanceof MutationRecord)
    this.assert.equal(mutation.type, "attributes")
    this.assert.equal(mutation.attributeName, "title")
    this.assert.equal(mutation.target, this.findElement("#root"))
  }

  async "test elementChanged receives MutationRecords when children are added"() {
    await this.appendChild("#root", document.createElement("span"))

    this.assert.equal(this.controller.elementMutations.length, 1)
    this.assert.equal(this.controller.elementMutations[0][0].type, "childList")
  }

  async "test elementChanged receives MutationRecords when text changes"() {
    await this.appendChild("#root", document.createTextNode("before"))
    this.controller.elementMutations.length = 0

    const text = this.findElement("#root").lastChild as Text
    text.data = "after"
    await this.nextFrame

    this.assert.equal(this.controller.elementMutations.length, 1)
    this.assert.equal(this.controller.elementMutations[0][0].type, "characterData")
  }

  async "test targetChanged receives MutationRecords only for the changed target's name"() {
    await this.setAttribute("#item1", "title", "changed")

    this.assert.equal(this.controller.itemMutations.length, 1)
    const [mutation] = this.controller.itemMutations[0]
    this.assert.equal(mutation.type, "attributes")
    this.assert.equal(mutation.target, this.findElement("#item1"))
  }

  async "test targetChanged receives MutationRecords for target descendants"() {
    await this.appendChild("#item2", document.createElement("span"))

    this.assert.equal(this.controller.itemMutations.length, 1)
    this.assert.equal(this.controller.itemMutations[0][0].target, this.findElement("#item2"))
  }

  async "test targetChanged reports every write to the target attribute"() {
    const item = this.findElement("#item1")
    const attribute = `data-${this.identifier}-target`

    item.setAttribute(attribute, "item other")
    item.setAttribute("title", "changed")
    item.setAttribute(attribute, "other item")
    item.setAttribute(attribute, "item")
    await this.nextFrame

    this.assert.deepEqual(this.changedAttributes(this.controller.itemMutations), [
      attribute,
      "title",
      attribute,
      attribute,
    ])
  }

  async "test repeated subtree moves preserve queued target changes"() {
    const root = this.findElement("#root")
    const item = this.findElement("#item1")
    const wrapper = document.createElement("div")
    wrapper.appendChild(item)
    await this.appendChild(root, wrapper)

    item.setAttribute("data-before-move", "")
    wrapper.remove()
    root.appendChild(wrapper)
    item.setAttribute("data-after-move", "")
    wrapper.remove()
    await this.nextFrame

    await this.setAttribute(item, "data-while-detached", "")
    await this.appendChild(root, wrapper)
    await this.setAttribute(item, "data-after-reinsertion", "")

    this.assert.deepEqual(this.changedAttributes(this.controller.itemMutations), [
      "data-before-move",
      "data-after-move",
      "data-after-reinsertion",
    ])
  }

  async "test targetChanged is not invoked for other targets or siblings"() {
    await this.setAttribute("#other1", "title", "changed")
    await this.setAttribute("#root", "title", "changed")

    this.assert.equal(this.controller.itemMutations.length, 0)
  }

  async "test targetChanged is invoked for targets connected after the controller"() {
    const item = document.createElement("div")
    item.setAttribute(`data-${this.identifier}-target`, "item")
    await this.appendChild("#root", item)
    this.controller.itemMutations.length = 0

    await this.setAttribute(item, "title", "changed")

    this.assert.equal(this.controller.itemMutations.length, 1)
  }

  async "test targetChanged is not invoked once a target is disconnected"() {
    const item = this.findElement("#item1")
    await this.remove(item)
    this.controller.itemMutations.length = 0

    await this.setAttribute(item, "title", "changed")

    this.assert.equal(this.controller.itemMutations.length, 0)
  }

  async "test callbacks are not invoked after the controller disconnects"() {
    const { controller } = this
    const root = this.findElement("#root")
    const item = this.findElement("#item1")
    await this.remove(root)
    controller.elementMutations.length = 0
    controller.itemMutations.length = 0

    await this.setAttribute(root, "title", "changed")
    await this.setAttribute(item, "title", "changed")

    this.assert.equal(controller.elementMutations.length, 0)
    this.assert.equal(controller.itemMutations.length, 0)
  }

  async "test target changes follow nested scopes when many targets are observed"() {
    const [identifier] = this.identifiers
    const targetAttribute = `data-${identifier}-target`
    this.application.register(
      identifier,
      class extends ChangeController {
        initialize() {
          this.markNestedTargets("data-inner-initialize")
        }

        connect() {
          this.markNestedTargets("data-inner-connect")
        }

        disconnect() {
          this.markNestedTargets("data-inner-disconnect")
        }

        private markNestedTargets(attributeName: string) {
          if (this.element.id === "nested") {
            this.element.querySelectorAll("#item, #dropped").forEach((item) => item.setAttribute(attributeName, ""))
          }
        }
      }
    )
    await this.renderFixture(`
      <div data-controller="${identifier}">
        ${`<span ${targetAttribute}="item"></span>`.repeat(8)}
        <div id="middle">
          <div id="nested">
            <div id="item" ${targetAttribute}="item"></div>
            <div id="dropped" ${targetAttribute}="item"></div>
          </div>
        </div>
      </div>
    `)
    const outer = this.controller
    const middle = this.findElement("#middle")
    const nestedElement = this.findElement("#nested")
    const item = this.findElement("#item")
    const dropped = this.findElement("#dropped")

    item.setAttribute("data-outer-before", "")
    dropped.removeAttribute(targetAttribute)
    nestedElement.setAttribute("data-controller", identifier)
    await this.setAttribute(middle, "data-controller", identifier)

    const inner = this.controllers.find(({ element }) => element === nestedElement)!
    this.assert.ok(inner)
    this.assert.deepEqual(this.changedAttributes(outer.itemMutations), ["data-outer-before", targetAttribute])
    this.assert.deepEqual(this.changedAttributes(inner.itemMutations), ["data-inner-connect"])

    await this.setAttribute(item, "data-inner-change", "")

    this.assert.deepEqual(this.changedAttributes(outer.itemMutations), ["data-outer-before", targetAttribute])
    this.assert.deepEqual(this.changedAttributes(inner.itemMutations), ["data-inner-connect", "data-inner-change"])

    nestedElement.removeAttribute("data-controller")
    await this.removeAttribute(middle, "data-controller")
    outer.itemMutations.length = 0
    await this.setAttribute(item, "data-outer-resumed", "")

    this.assert.deepEqual(this.changedAttributes(outer.itemMutations), ["data-outer-resumed"])
    this.assert.deepEqual(this.changedAttributes(inner.itemMutations), ["data-inner-connect", "data-inner-change"])
  }

  async "test target changes follow a nested controller added and moved in the same turn"() {
    const [identifier] = this.identifiers
    const targetAttribute = `data-${identifier}-target`
    const changes: [string, string, string | null][] = []
    this.application.register(
      identifier,
      class extends Controller {
        static targets = ["item"]
        itemTargetChanged?: (records: MutationRecord[]) => void

        initialize() {
          if (this.element.id !== "destination") {
            this.itemTargetChanged = (records) => {
              for (const { attributeName, target } of records) {
                changes.push([this.element.id, (target as Element).id, attributeName])
              }
            }
          }
          this.markInnerTargets("data-inner-initialize")
        }

        connect() {
          this.markInnerTargets("data-inner-connect")
        }

        itemTargetConnected(target: Element) {
          if (this.element.id === "destination") target.setAttribute("data-destination-connected", "")
        }

        private markInnerTargets(attributeName: string) {
          if (this.element.id === "inner") {
            this.element.querySelectorAll("#item, #dropped").forEach((item) => item.setAttribute(attributeName, ""))
          }
        }
      }
    )
    await this.renderFixture(`
      <div id="outer" data-controller="${identifier}">
        <div id="inner">
          <div id="item" ${targetAttribute}="item"></div>
          <div id="dropped" ${targetAttribute}="item"></div>
        </div>
      </div>
      <div id="destination" data-controller="${identifier}"></div>
    `)
    const item = this.findElement("#item")
    const inner = this.findElement("#inner")

    item.setAttribute("data-outer-before", "")
    this.findElement("#dropped").removeAttribute(targetAttribute)
    inner.setAttribute("data-controller", identifier)
    await this.appendChild("#destination", inner)

    this.assert.deepEqual(
      changes.filter(([owner]) => owner !== "inner"),
      [
        ["outer", "item", "data-outer-before"],
        ["outer", "dropped", targetAttribute],
      ]
    )
    this.assert.deepEqual(
      changes.filter(([owner]) => owner === "inner"),
      [["inner", "item", "data-inner-connect"]]
    )

    changes.length = 0
    await this.setAttribute(item, "data-later", "")

    this.assert.deepEqual(changes, [["inner", "item", "data-later"]])

    changes.length = 0
    this.findElement("#destination").setAttribute("data-before-move", "")
    item.setAttribute("data-inner-before-move", "")
    await this.appendChild("#destination", item)

    this.assert.ok(item.hasAttribute("data-destination-connected"))
    this.assert.deepEqual(changes, [["inner", "item", "data-inner-before-move"]])
  }

  async "test a target callback defined by connect is available for a later target"() {
    const changes: MutationRecord[] = []
    this.application.register(
      "target-only",
      class extends Controller {
        itemTargetChanged?: (records: MutationRecord[]) => void

        connect() {
          this.itemTargetChanged = (records) => changes.push(...records)
        }
      }
    )
    await this.renderFixture('<div id="root" data-controller="target-only"></div>')
    const item = document.createElement("div")
    item.setAttribute("data-target-only-target", "item")
    await this.appendChild("#root", item)

    await this.setAttribute(item, "title", "changed")

    this.assert.strictEqual(changes.length, 1)
    this.assert.strictEqual(changes[0].target, item)
    this.assert.strictEqual(changes[0].attributeName, "title")
  }

  async "test removed descendants keep mutations recorded before native delivery"() {
    const item = this.findElement("#item1")
    const descendant = document.createElement("span")
    await this.appendChild(item, descendant)
    const { elementMutations, itemMutations } = this.controller
    elementMutations.length = 0
    itemMutations.length = 0

    descendant.remove()
    descendant.setAttribute("title", "changed before delivery")
    this.assert.deepEqual(elementMutations, [])
    this.assert.deepEqual(itemMutations, [])
    await this.nextFrame

    for (const batches of [elementMutations, itemMutations]) {
      this.assert.strictEqual(batches.length, 1)
      const [removal, attribute] = batches[0]
      this.assert.strictEqual(batches[0].length, 2)
      this.assert.strictEqual(removal.type, "childList")
      this.assert.strictEqual(removal.removedNodes[0], descendant)
      this.assert.strictEqual(attribute.attributeName, "title")
      this.assert.strictEqual(attribute.target, descendant)
    }
  }

  async "test overlapping targets of the same name report an attribute change once"() {
    const item = document.createElement("span")
    item.setAttribute(`data-${this.identifier}-target`, "item")
    await this.appendChild("#item1", item)
    this.controller.itemMutations.length = 0

    await this.setAttribute(item, "title", "changed")

    const { itemMutations } = this.controller
    this.assert.strictEqual(itemMutations.length, 1)
    this.assert.strictEqual(itemMutations[0].length, 1)
    this.assert.strictEqual(itemMutations[0][0].target, item)
  }

  async "test the target-only observer captures mutations made in a target connected callback"() {
    this.application.register("target-only", TargetOnlyChangeController)
    await this.renderFixture(`
      <div id="root" data-controller="target-only">
        <div id="initial" data-target-only-target="item"></div>
      </div>
    `)
    const [controller] = this.application.controllers as TargetOnlyChangeController[]
    const initial = this.findElement("#initial")
    const added = document.createElement("div")
    added.setAttribute("data-target-only-target", "item")
    await this.appendChild("#root", added)

    this.assert.strictEqual(controller.records.length, 2)
    this.assert.strictEqual(controller.records[0].target, initial)
    this.assert.strictEqual(controller.records[1].target, added)
    this.assert.deepEqual(
      controller.records.map(({ attributeName }) => attributeName),
      ["data-from-connected", "data-from-connected"]
    )
  }

  async "test a target added during a connected callback starts reporting when it connects"() {
    const added = document.createElement("div")
    added.setAttribute("data-target-only-target", "item")
    const activity: (string | null)[] = []
    this.application.register(
      "target-only",
      class extends TargetOnlyChangeController {
        itemTargetConnected(element: Element) {
          if (element.id === "trigger") {
            this.element.appendChild(added)
          } else {
            activity.push("connected")
            super.itemTargetConnected(element)
          }
        }

        itemTargetChanged(records: MutationRecord[]) {
          activity.push(...records.map(({ attributeName }) => attributeName))
        }
      }
    )
    await this.renderFixture('<div id="root" data-controller="target-only"></div>')
    const trigger = document.createElement("div")
    trigger.id = "trigger"
    trigger.setAttribute("data-target-only-target", "item")
    await this.appendChild("#root", trigger)
    this.assert.ok(added.isConnected)
    this.assert.deepEqual(activity, [])

    await this.setAttribute(added, "data-before-connected", "")
    this.assert.deepEqual(activity, ["connected", "data-from-connected"])

    await this.setAttribute(added, "title", "changed after connection")
    this.assert.deepEqual(activity, ["connected", "data-from-connected", "title"])
  }

  async "test a target reinserted during its disconnected callback waits for a new connection"() {
    const activity: (string | null)[] = []
    this.application.register(
      "target-only",
      class extends TargetOnlyChangeController {
        itemTargetConnected(element: Element) {
          activity.push("connected")
          super.itemTargetConnected(element)
        }

        itemTargetDisconnected(element: Element) {
          activity.push("disconnected")
          this.element.appendChild(element)
        }

        itemTargetChanged(records: MutationRecord[]) {
          activity.push(...records.map(({ attributeName }) => attributeName))
        }
      }
    )
    await this.renderFixture(`
      <div data-controller="target-only">
        <div id="item" data-target-only-target="item"></div>
      </div>
    `)
    const item = this.findElement("#item")
    this.assert.deepEqual(activity, ["connected", "data-from-connected"])
    activity.length = 0

    await this.remove(item)
    this.assert.ok(item.isConnected)
    this.assert.deepEqual(activity, ["disconnected"])

    await this.setAttribute(item, "data-before-reconnected", "")
    this.assert.deepEqual(activity, ["disconnected", "connected", "data-from-connected"])

    await this.setAttribute(item, "title", "changed after reconnection")
    this.assert.deepEqual(activity, ["disconnected", "connected", "data-from-connected", "title"])
  }

  async "test a target inserted by an initial value callback is observed before its connected callback"() {
    this.application.register(
      "target-only",
      class extends TargetOnlyChangeController {
        static values = { insert: Boolean }

        insertValueChanged(insert: boolean) {
          if (insert) {
            this.element.insertAdjacentHTML(
              "beforeend",
              `<div id="from-value" data-target-only-target="item"></div>
               <div id="remove-on-connect" data-target-only-target="item"></div>`
            )
          }
        }
      }
    )
    await this.renderFixture('<div data-controller="target-only" data-target-only-insert-value="true"></div>')

    const [controller] = this.application.controllers as TargetOnlyChangeController[]
    this.assert.deepEqual(
      controller.records.map(({ attributeName }) => attributeName),
      ["data-from-connected", "data-from-connected"]
    )
    const [kept, removed] = controller.records
    this.assert.strictEqual(kept.target, this.findElement("#from-value"))
    const removedItem = removed.target as Element
    this.assert.strictEqual(removedItem.id, "remove-on-connect")
    this.assert.notOk(removedItem.isConnected)

    await this.setAttribute(removedItem, "title", "changed after removal")

    this.assert.strictEqual(controller.records.length, 2)
  }

  async "test an initial value callback can remove a form control that shadows getAttribute"() {
    const activity: (string | null)[] = []
    const errors: Error[] = []
    this.application.handleError = (error) => errors.push(error)
    this.application.register(
      "target-only",
      class extends Controller {
        static targets = ["item"]
        static values = { ready: Boolean }

        readyValueChanged(ready: boolean) {
          if (ready) {
            activity.push("value")
            this.element.querySelector('input[name="getAttribute"]')?.remove()
          }
        }

        itemTargetConnected() {
          activity.push("target connected")
        }

        connect() {
          activity.push("connect")
        }

        itemTargetChanged(records: MutationRecord[]) {
          activity.push(...records.map(({ attributeName }) => attributeName))
        }
      }
    )

    await this.renderFixture(`
      <div data-controller="target-only" data-target-only-ready-value="true">
        <form id="item" data-target-only-target="item">
          <input name="getAttribute">
        </form>
      </div>
    `)
    await this.setAttribute("#item", "title", "changed after connection")

    this.assert.deepEqual(activity, ["value", "target connected", "connect", "title"])
    this.assert.deepEqual(errors, [])
  }

  async "test a target removed in its connected callback stops reporting until reinserted"() {
    this.application.register("target-only", TargetOnlyChangeController)
    await this.renderFixture(`<div id="root" data-controller="target-only"></div>`)
    const [controller] = this.application.controllers as TargetOnlyChangeController[]
    const item = document.createElement("div")
    item.id = "remove-on-connect"
    item.setAttribute("data-target-only-target", "item")

    await this.appendChild("#root", item)

    this.assert.notOk(item.isConnected)
    this.assert.strictEqual(controller.records.length, 1)
    this.assert.strictEqual(controller.records[0].attributeName, "data-from-connected")
    this.assert.strictEqual(controller.records[0].target, item)

    await this.setAttribute(item, "title", "changed after removal")

    this.assert.strictEqual(controller.records.length, 1)

    item.id = "reinserted"
    await this.appendChild("#root", item)
    await this.setAttribute(item, "title", "changed after reinsertion")

    const record = controller.records[controller.records.length - 1]
    this.assert.strictEqual(record.attributeName, "title")
    this.assert.strictEqual(record.target, item)
  }

  async "test target removal preserves queued records without invoking callbacks synchronously"() {
    const [removed, remaining] = this.findElements("#item1", "#item2")
    const received: MutationRecord[] = []
    let disconnecting = false
    let notifiedWhileDisconnecting = false
    this.application.register(
      this.identifiers[0],
      class extends ChangeController {
        itemTargetDisconnected(element: Element) {
          if (element === removed) {
            disconnecting = true
            remaining.setAttribute("data-remaining", "")
            removed.setAttribute("data-after-disconnect", "")
            disconnecting = false
          }
        }

        itemTargetChanged(records: MutationRecord[]) {
          if (disconnecting) notifiedWhileDisconnecting = true
          received.push(...records)
        }
      }
    )

    removed.remove()
    removed.setAttribute("data-removed", "")
    this.assert.deepEqual(received, [])
    await this.nextFrame

    this.assert.notOk(notifiedWhileDisconnecting)
    this.assert.deepEqual(
      received.map(({ attributeName }) => attributeName),
      ["data-removed", "data-remaining"]
    )
  }

  async "test an unrelated controller can reinsert a target without losing its changes"() {
    const [identifier] = this.identifiers
    const root = this.findElement("#root")
    const item = this.findElement("#item1")
    const descendant = document.createElement("span")
    const unrelated = document.createElement("div")
    this.application.register(
      identifier,
      class extends ChangeController {
        connect() {
          if (this.element === unrelated) {
            root.appendChild(item)
            descendant.setAttribute("data-reattached", "")
          }
        }
      }
    )
    await this.appendChild(item, descendant)
    await this.appendChild(this.fixtureElement, unrelated)
    const { itemMutations } = this.controller
    itemMutations.length = 0
    item.setAttribute("data-before", "")
    item.remove()
    await this.setAttribute(unrelated, "data-controller", identifier)

    this.assert.deepEqual(this.changedAttributes(itemMutations), ["data-before", "data-reattached"])

    await this.setAttribute(descendant, "data-later", "")

    this.assert.deepEqual(this.changedAttributes(itemMutations), ["data-before", "data-reattached", "data-later"])
  }

  async "test a target keeps its observation after duplicate token removal and a paused move"() {
    const item = this.findElement("#item1")
    const attribute = `data-${this.identifier}-target`
    const removeTrigger = document.createElement("div")
    const reinsertTrigger = document.createElement("div")
    for (const trigger of [removeTrigger, reinsertTrigger]) trigger.setAttribute(attribute, "other")
    this.application.register(
      this.identifiers[0],
      class extends ChangeController {
        otherTargetConnected(element: Element) {
          if (element === removeTrigger) item.remove()
          if (element === reinsertTrigger) this.element.appendChild(item)
        }
      }
    )

    await this.setAttribute(item, attribute, "item item")
    await this.setAttribute(item, attribute, "item")
    const { itemMutations } = this.controller
    itemMutations.length = 0

    await this.setAttribute(item, "title", "changed")
    this.assert.strictEqual(itemMutations[0][0].attributeName, "title")
    itemMutations.length = 0

    await this.appendChild("#root", removeTrigger)
    this.assert.notOk(item.isConnected)
    await this.setAttribute(item, "title", "changed while detached")
    this.assert.deepEqual(itemMutations, [])

    await this.appendChild("#root", reinsertTrigger)
    this.assert.ok(item.isConnected)
    await this.setAttribute(item, "title", "changed after reinsertion")
    this.assert.strictEqual(itemMutations.length, 1)
    this.assert.strictEqual(itemMutations[0][0].target, item)
    this.assert.strictEqual(itemMutations[0][0].attributeName, "title")
  }

  async "test a paused target resumes after another target is replaced"() {
    const detachTrigger = document.createElement("span")
    const reinsertTrigger = document.createElement("span")
    for (const trigger of [detachTrigger, reinsertTrigger]) trigger.setAttribute("data-row-target", "other")
    this.application.register(
      "row",
      class extends ChangeController {
        otherTargetConnected(element: Element) {
          if (element === detachTrigger) nested.remove()
          if (element === reinsertTrigger) this.element.appendChild(item)
        }
      }
    )
    // Fill the index before connecting a nested scope large enough to enable reuse.
    await this.renderFixture(`
      <div id="root" data-controller="row">
        <div id="nested">
          <span id="item" data-row-target="item"></span>
          ${"<span></span>".repeat(8)}
        </div>
        <span id="retired" data-row-target="item"></span>
        ${'<span data-row-target="item"></span>'.repeat(6)}
      </div>
    `)
    const outer = this.controller
    const nested = this.findElement("#nested")
    const item = this.findElement("#item")
    const retired = this.findElement("#retired")

    await this.setAttribute(nested, "data-controller", "row")
    const inner = this.controllers.find(({ element }) => element === nested)!
    await this.setAttribute(item, "data-inner-change", "")
    this.assert.deepEqual(this.changedAttributes(inner.itemMutations), ["data-inner-change"])

    await this.appendChild("#root", detachTrigger)
    await this.remove(retired)
    const replacement = document.createElement("span")
    replacement.setAttribute("data-row-target", "item")
    await this.appendChild("#root", replacement)

    await this.appendChild("#root", reinsertTrigger)
    await this.setAttribute(item, "data-outer-change", "")
    this.assert.notOk(retired.isConnected)
    this.assert.deepEqual(this.changedAttributes(outer.itemMutations), ["data-outer-change"])
  }

  async "test a form stops reporting target changes when a control shadows getAttribute"() {
    const errors: Error[] = []
    this.application.handleError = (error) => errors.push(error)
    const attribute = `data-${this.identifier}-target`
    const form = document.createElement("form")
    form.setAttribute(attribute, "item")
    await this.appendChild("#root", form)

    const input = document.createElement("input")
    input.name = "getAttribute"
    await this.appendChild<Element>(form, input)
    this.assert.strictEqual<unknown>(form.getAttribute, input)
    this.assert.strictEqual(this.controller.itemMutations[0][0].addedNodes[0], input)

    await this.setAttribute(form, attribute, "other")
    this.assert.ok(form.isConnected)
    this.controller.itemMutations.length = 0
    await this.setAttribute(form, "title", "changed after target removal")

    this.assert.deepEqual(this.controller.itemMutations, [])
    this.assert.deepEqual(errors, [])
  }

  async "test unloading a controller cancels queued element and target changes"() {
    const { controller } = this
    this.findElement("#root").setAttribute("title", "root changed")
    this.findElement("#item1").setAttribute("title", "target changed")

    this.application.unload(this.identifiers[0])
    await this.nextFrame

    this.assert.deepEqual(controller.elementMutations, [])
    this.assert.deepEqual(controller.itemMutations, [])
  }

  async "test discovering a change callback does not read a getter"() {
    let reads = 0
    let connected = false
    const errors: Error[] = []
    this.application.handleError = (error) => errors.push(error)
    this.application.register(
      this.identifiers[0],
      class extends ChangeController {
        get otherTargetChanged() {
          reads++
          throw new Error("reading a target change callback getter")
        }

        connect() {
          connected = true
        }
      }
    )

    await this.setAttribute("#other1", "title", "ignored by the target observer")
    await this.setAttribute("#item1", "title", "reported by the target observer")

    this.assert.strictEqual(reads, 0)
    this.assert.deepEqual(errors, [])
    this.assert.ok(connected)
    this.assert.strictEqual(this.controller.itemMutations.length, 1)
  }

  async "test a controller connects when its properties cannot be inspected"() {
    let connected = false
    const errors: Error[] = []
    this.application.handleError = (error) => errors.push(error)
    this.application.register(
      "proxy",
      class extends Controller {
        constructor(context: Context) {
          super(context)
          const controller: this = new Proxy(this, {
            ownKeys() {
              throw new Error("cannot enumerate controller properties")
            },
            getPrototypeOf() {
              return controller
            },
          })
          return controller
        }

        connect() {
          connected = true
        }

        elementChanged() {}
      }
    )

    await this.renderFixture('<div data-controller="proxy"></div>')

    this.assert.ok(connected)
    this.assert.deepEqual(errors, [])
  }

  private changedAttributes(batches: MutationRecord[][]) {
    return batches.reduce<(string | null)[]>(
      (names, records) => names.concat(records.map(({ attributeName }) => attributeName)),
      []
    )
  }
}
