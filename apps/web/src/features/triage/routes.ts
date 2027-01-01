import { createRoute, lazyRouteComponent } from '@tanstack/react-router'

import { rootRoute } from '#app/root-route.ts'

export const ROUTE = '/$workspace/$project/triage'

const triageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '$workspace/$project/triage',
  component: lazyRouteComponent(() => import('./TriagePage.tsx'), 'TriagePage'),
})

const workspaceTriageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'workspaces/$workspace/triage',
  component: lazyRouteComponent(() => import('./WorkspaceTriagePage.tsx'), 'WorkspaceTriagePage'),
})

export const triageRoutes = [triageRoute, workspaceTriageRoute]
