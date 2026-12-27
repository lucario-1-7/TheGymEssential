// The chart library is about a third of the app's code, so it is loaded once a page with charts
// has opened instead of slowing down every app start.
export const loadTrendChart = () => import('../components/TrendChartImpl')
