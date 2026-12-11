import { ApplicationTestCase } from "../../cases/application_test_case"
import { Controller } from "../../../core/controller"

const events: string[] = []

class ListenerController extends Controller {
  record(event: Event) {
    events.push(event.type)
  }
}

class AnnouncerController extends Controller {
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
    this.application.register(
      "watcher",
      class extends Controller {
        initialize() {
          events.push("watcher initialized")
          this.element.dispatchEvent(new CustomEvent("announcer:connected", { bubbles: true }))
        }
      }
    )

    const element = this.replacePlaceholder("announcer watcher", "announcer:connected->listener#record")
    await this.nextFrame
    this.assert.deepEqual(events, ["announcer:connected", "watcher initialized"])

    await this.triggerEvent(element, "announcer:connected")
    this.assert.deepEqual(events, ["announcer:connected", "watcher initialized", "announcer:connected"])
  }

  async "test a native event from connect on an inserted form reaches its ancestor action"() {
    this.application.register(
      "form-announcer",
      class extends Controller {
        connect() {
          this.element.dispatchEvent(new CustomEvent("ready", { bubbles: true }))
        }
      }
    )
    const form = document.createElement("form")
    form.setAttribute("data-controller", "form-announcer")
    form.setAttribute("data-action", "ready->listener#record")
    form.innerHTML = '<input type="hidden" name="closest"><input type="hidden" name="parentElement">'
    this.findElement("#placeholder").replaceWith(form)
    await this.nextFrame

    this.assert.deepEqual(events, ["ready"])
  }

  async "test connect still runs before a microtask can remove the inserted element"() {
    this.application.register(
      "short-lived",
      class extends AnnouncerController {
        connect() {
          events.push(this.element.isConnected ? "connected" : "detached")
          super.connect()
        }

        disconnect() {
          events.push("disconnected")
        }
      }
    )
    const element = this.replacePlaceholder("short-lived", "short-lived:connected->listener#record")
    queueMicrotask(() => element.remove())
    await this.nextFrame

    this.assert.deepEqual(events, ["connected", "short-lived:connected", "disconnected"])
    this.assert.notOk(this.application.dispatcher.eventListeners.some((listener) => listener.eventTarget === element))
  }

  async "test connecting a controller leaves an unrelated sibling action change to its observer"() {
    await this.renderFixture(`
      <div data-controller="listener">
        <button data-action="click->listener#record">Run</button>
        <div id="placeholder"></div>
      </div>
    `)

    const button = this.findElement("button")
    this.application.register(
      "sibling-trigger",
      class extends Controller {
        connect() {
          button.dispatchEvent(new Event("click", { bubbles: true }))
        }
      }
    )
    button.setAttribute("data-action", "pointerup->listener#record")
    this.replacePlaceholder("sibling-trigger")
    await this.nextFrame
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
          <div id="placeholder"></div>
        </div>
      </div>
    `)

    this.findElement("button").setAttribute("data-action", "announcer:connected@window->listener#record:once")
    this.replacePlaceholder("announcer")
    await this.nextFrame
    this.assert.deepEqual(events, [])

    await this.triggerEvent("#outer", "announcer:connected")
    await this.triggerEvent("#outer", "announcer:connected")
    this.assert.deepEqual(events, ["announcer:connected"])
  }

  async "test registering a controller leaves pending actions to their usual observer"() {
    const element = this.replacePlaceholder("late")
    await this.nextFrame
    element.setAttribute("data-action", "late:connected->listener#record")

    this.application.register("late", AnnouncerController)
    this.assert.deepEqual(events, [])

    await this.triggerEvent(element, "late:connected")
    this.assert.deepEqual(events, [])
    await this.triggerEvent(element, "late:connected")
    this.assert.deepEqual(events, ["late:connected"])
  }

  async "test a native listener added by connect keeps its order after action observation"() {
    this.application.register(
      "native-listener",
      class extends Controller {
        connect() {
          this.element.addEventListener("click", (event) => {
            events.push("native")
            event.stopImmediatePropagation()
          })
        }
      }
    )

    const element = this.replacePlaceholder("native-listener", "click->listener#record")
    await this.nextFrame
    await this.triggerEvent(element, "click")

    this.assert.deepEqual(events, ["native"])
  }

  async "test a receiver unloaded and registered during connect keeps its native listener order"() {
    this.application.register(
      "reloader",
      class extends Controller {
        connect() {
          this.application.unload("listener")
          this.application.register("listener", ListenerController)
          this.application.unload("listener")
          this.element.addEventListener("click", (event) => {
            events.push("native")
            event.stopImmediatePropagation()
          })
          this.application.register("listener", ListenerController)
          this.element.dispatchEvent(new Event("click", { bubbles: true }))
        }
      }
    )

    this.replacePlaceholder("reloader", "click->listener#record")
    await this.nextFrame
    this.assert.deepEqual(events, ["native"])
  }

  async "test a local once action on the inserted element waits for the action observer"() {
    const element = this.replacePlaceholder(
      "announcer",
      "announcer:connected->listener#record announcer:connected->listener#record:once"
    )
    await this.nextFrame
    this.assert.deepEqual(events, ["announcer:connected"])

    await this.triggerEvent(element, "announcer:connected")
    await this.triggerEvent(element, "announcer:connected")
    this.assert.deepEqual(events, [
      "announcer:connected",
      "announcer:connected",
      "announcer:connected",
      "announcer:connected",
    ])
  }

  async "test an action removed by a throwing connect does not receive later events"() {
    const error = new Error("connect failed")
    const errors: Error[] = []
    this.application.handleError = (reason) => errors.push(reason)
    this.application.register(
      "failing-announcer",
      class extends AnnouncerController {
        connect() {
          super.connect()
          this.element.removeAttribute("data-action")
          throw error
        }
      }
    )

    const element = this.replacePlaceholder("failing-announcer", "failing-announcer:connected->listener#record")
    await this.nextFrame
    this.assert.deepEqual(errors, [error])
    this.assert.deepEqual(events, ["failing-announcer:connected"])

    await this.triggerEvent(element, "failing-announcer:connected")
    this.assert.deepEqual(events, ["failing-announcer:connected"])
  }

  private replacePlaceholder(identifiers: string, action?: string) {
    const element = document.createElement("div")
    element.setAttribute("data-controller", identifiers)
    if (action) element.setAttribute("data-action", action)
    this.findElement("#placeholder").replaceWith(element)
    return element
  }
}
