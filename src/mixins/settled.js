import Vue from "vue";
import { isEqual } from "lodash";

/**
 * Computed properties that re-render the component only when their value
 * changes. An ordinary one re-renders it whenever anything it reads changes,
 * even if it comes out the same: every ply of the move list reads the current
 * position, so all of them were rendered again at each step through a game.
 *
 * Unlike computed properties, these are worked out from the start and again
 * at each change, before the component renders, whether or not they are used.
 * So a getter must allow for props that aren't given, and be cheap.
 */
export default function settled(getters) {
  return {
    created() {
      Object.keys(getters).forEach((name) => {
        // Only the count of changes is reactive, so that Vue doesn't make
        // the values themselves reactive too
        const changes = Vue.observable({ count: 0 });
        let current;
        Object.defineProperty(this, name, {
          configurable: true,
          enumerable: true,
          get: () => (changes.count, current),
        });
        this.$watch(
          getters[name],
          (value) => {
            if (!isEqual(value, current)) {
              current = value;
              changes.count += 1;
            }
          },
          { immediate: true }
        );
      });
    },
  };
}
