// Lets typescript-eslint type .vue imports. vue-tsc still checks the real component.
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent;
  export default component;
}
