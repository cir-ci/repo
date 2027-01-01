// favicon.svg is in every built Storybook, so the image is a real request.
const Page = ({ loading }) => (
  <div style={{ width: 200 }}>
    <div style={{ height: 9000, background: '#e5e7eb' }} />
    <img src="./favicon.svg" alt="" loading={loading} style={{ width: 100, height: 100 }} />
  </div>
)

export default { title: 'Broken/Images', component: Page }

/** Far below the viewport, where a lazy image doesn't load until it is scrolled to. */
export const Lazy = { args: { loading: 'lazy' } }

/** An image that never settles, as one whose server never answers. */
export const Stuck = {
  play: () => {
    HTMLImageElement.prototype.decode = () => new Promise(() => {})
  },
}
