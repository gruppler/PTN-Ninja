// Vue reads the name of a prop's type from the source of its constructor each
// time it checks a prop, thousands of times for each step through a game, and
// core-js's Function.prototype.toString is slow. These give the same text.
export default () => {
  [String, Number, Boolean, Array, Object, Function].forEach((type) => {
    const source = Function.prototype.toString.call(type);
    Object.defineProperty(type, "toString", {
      configurable: true,
      writable: true,
      value: () => source,
    });
  });
};
