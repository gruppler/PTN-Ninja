/**
 * Leaves the component as it was last rendered while `isShown(vm)` is false,
 * for panels kept in the page while they can't be seen (a closed drawer's, or
 * another tab's). Watchers and computed properties carry on as usual, and it
 * renders again as soon as it's shown.
 */
export default function renderWhileShown(isShown) {
  return {
    beforeCreate() {
      const { render } = this.$options;
      this.$options.render = function (...args) {
        return !isShown(this) && this._vnode
          ? this._vnode
          : render.apply(this, args);
      };
    },
  };
}
