import { ApplicationTestCase } from "../../cases/application_test_case"
import { Controller } from "../../../core/controller"

const events: string[] = []

class ListenerController extends Controller {
  record(event: Event) {
    events.push(event.type)
  }
}

class AnnouncerController extends Controller {
  initialize() {
    this.dispatch("initialized")
  }

  connect() {
    this.dispatch("connected")
  }
}

export default class ActionInsertionTests extends ApplicationTestCase {
  fixtureHTML = `
    <div id="listener" data-controller="listener">
      <div id="placeholder"></div>
    </div>
  `

  setupApplication() {
    events.length = 0
    this.application.register("listener", ListenerController)
    this.application.register("announcer", AnnouncerController)
  }

  async "test an event dispatched from connect() of an inserted element invokes an ancestor's action"() {
    const element = this.createAnnouncerElement("announcer:connected->listener#record")

    this.findElement("#placeholder").replaceWith(element)
    await this.nextFrame

    this.assert.deepEqual(events, ["announcer:connected"])

    await this.triggerEvent(element, "announcer:connected")

    this.assert.deepEqual(events, ["announcer:connected", "announcer:connected"])
  }

  async "test an event dispatched from initialize() of an inserted element invokes an ancestor's action"() {
    const element = this.createAnnouncerElement("announcer:initialized->listener#record")

    this.findElement("#placeholder").replaceWith(element)
    await this.nextFrame

    this.assert.deepEqual(events, ["announcer:initialized"])
  }

  async "test an event dispatched from connect() of an added controller invokes an action added alongside it"() {
    const element = this.findElement("#listener")

    element.setAttribute("data-action", "announcer:connected->listener#record")
    element.setAttribute("data-controller", "listener announcer")
    await this.nextFrame

    this.assert.deepEqual(events, ["announcer:connected"])
  }

  async "test an event dispatched from connect() of a registered controller invokes an action added before registering"() {
    const element = this.findElement("#placeholder")

    this.application.unload("announcer")
    await this.setAttribute(element, "data-controller", "announcer")

    element.setAttribute("data-action", "announcer:connected->listener#record")
    this.application.register("announcer", AnnouncerController)
    await this.nextFrame

    this.assert.deepEqual(events, ["announcer:connected"])
  }

  async "test an ancestor form with a named closest control does not disrupt action binding"() {
    await this.renderFixture(`
      <div data-controller="listener">
        <form>
          <input type="hidden" name="closest">
          <div id="placeholder"></div>
        </form>
      </div>
    `)

    const element = this.createAnnouncerElement("announcer:connected->listener#record")
    this.findElement("#placeholder").replaceWith(element)
    await this.nextFrame

    this.assert.deepEqual(events, ["announcer:connected"])
  }

  async "test an inserted form's action can reach an ancestor past named form controls"() {
    const form = document.createElement("form")
    form.setAttribute("data-controller", "announcer")
    form.setAttribute("data-action", "announcer:connected->listener#record")
    form.innerHTML = '<input type="hidden" name="closest"><input type="hidden" name="parentElement">'
    this.findElement("#placeholder").replaceWith(form)
    await this.nextFrame

    this.assert.deepEqual(events, ["announcer:connected"])
    await this.triggerEvent(form, "announcer:connected")
    this.assert.deepEqual(events, ["announcer:connected", "announcer:connected"])
  }

  async "test registering a controller leaves an unrelated sibling action change to its observer"() {
    await this.renderFixture(`
      <div data-controller="listener">
        <button data-action="click->listener#record">Run</button>
        <div data-controller="late"></div>
      </div>
    `)

    const button = this.findElement("button")
    button.setAttribute("data-action", "pointerup->listener#record")
    this.application.register("late", Controller)

    await this.triggerEvent(button, "click")
    this.assert.deepEqual(events, ["click"])

    await this.triggerEvent(button, "click")
    await this.triggerEvent(button, "pointerup")
    this.assert.deepEqual(events, ["click", "pointerup"])
  }

  async "test an unrelated nested controller does not consume a pending global once action"() {
    await this.renderFixture(`
      <div id="outer" data-controller="listener">
        <button>Run</button>
        <div data-controller="listener">
          <div data-controller="late"></div>
        </div>
      </div>
    `)

    this.findElement("button").setAttribute("data-action", "pulse@window->listener#record:once")
    this.application.register(
      "late",
      class extends Controller {
        connect() {
          this.dispatch("pulse", { prefix: "" })
        }
      }
    )
    await this.nextFrame
    this.assert.deepEqual(events, [])

    await this.triggerEvent("#outer", "pulse")
    await this.triggerEvent("#outer", "pulse")
    this.assert.deepEqual(events, ["pulse"])
  }

  async "test a local action connects early alongside a global once action on a replacement element"() {
    const previous = this.findElement("#placeholder")
    previous.setAttribute("data-action", "pulse@window->listener#record:once")
    await this.nextFrame
    await this.triggerEvent(previous, "pulse")
    this.assert.deepEqual(events, ["pulse"])

    const element = this.createAnnouncerElement(
      "pulse@window->listener#record:once announcer:connected->listener#record"
    )
    previous.replaceWith(element)
    await this.nextFrame
    this.assert.deepEqual(events, ["pulse", "announcer:connected"])

    await this.triggerEvent(element, "pulse")
    await this.triggerEvent(element, "pulse")
    this.assert.deepEqual(events, ["pulse", "announcer:connected", "pulse"])
  }

  async "test a newly declared scope keeps its local once action after initialization"() {
    this.application.register(
      "late",
      class extends Controller {
        initialize() {
          this.element.setAttribute("data-controller", "late listener")
          this.dispatch("pulse", { prefix: "" })
        }
      }
    )
    const element = this.createAnnouncerElement("pulse->listener#record:once")
    element.setAttribute("data-controller", "late")
    this.findElement("#placeholder").replaceWith(element)
    await this.nextFrame
    this.assert.deepEqual(events, [])

    await this.triggerEvent(element, "pulse")
    await this.triggerEvent(element, "pulse")
    this.assert.deepEqual(events, ["pulse"])
  }

  async "test a prepared action removed during initialization releases its listener"() {
    this.application.register(
      "late",
      class extends Controller {
        initialize() {
          this.dispatch("pulse", { prefix: "" })
          this.element.removeAttribute("data-action")
        }
      }
    )
    const element = this.createAnnouncerElement("pulse->listener#record")
    element.setAttribute("data-controller", "late")
    this.findElement("#placeholder").replaceWith(element)
    await this.nextFrame

    this.assert.deepEqual(events, ["pulse"])
    this.assert.notOk(this.application.dispatcher.eventListeners.some((listener) => listener.eventTarget === element))
  }

  async "test preparing bindings keeps the native order of an existing listener"() {
    const element = this.findElement("#placeholder")
    element.setAttribute("data-action", "click->listener#record")
    await this.nextFrame
    // Removing the binding keeps its native listener cached for this element.
    element.removeAttribute("data-action")
    await this.nextFrame
    element.addEventListener("click", (event) => {
      events.push("native")
      event.stopImmediatePropagation()
    })

    element.setAttribute("data-action", "click->listener#record")
    element.setAttribute("data-controller", "announcer")
    await this.nextFrame
    await this.triggerEvent(element, "click")

    this.assert.deepEqual(events, ["click", "native"])
  }

  async "test adopting a prepared listener keeps the native order established during initialization"() {
    this.application.register(
      "late",
      class extends ListenerController {
        initialize() {
          this.element.addEventListener("click", (event) => {
            events.push("native")
            event.stopImmediatePropagation()
          })
        }
      }
    )
    const element = this.createAnnouncerElement("click->listener#record click->late#record")
    element.setAttribute("data-controller", "late")
    this.findElement("#placeholder").replaceWith(element)
    await this.nextFrame
    await this.triggerEvent(element, "click")

    this.assert.deepEqual(events, ["native"])
  }

  private createAnnouncerElement(action: string) {
    const element = document.createElement("div")
    element.setAttribute("data-controller", "announcer")
    element.setAttribute("data-action", action)
    return element
  }
}
