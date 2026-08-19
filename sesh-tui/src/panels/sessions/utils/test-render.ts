import type { testRender } from "@opentui/solid";

export type TestRender = Awaited<ReturnType<typeof testRender>>;

export class TestRenderFixture {
  #current: TestRender | undefined;

  track(render: TestRender): TestRender {
    this.#current = render;
    return render;
  }

  destroy(): void {
    this.#current?.renderer.destroy();
    this.#current = undefined;
  }
}
