import { manualTask } from './manualTask.ts'
import { chats } from './chats.ts'
import { nineRouter } from './nineRouter.ts'
import { team } from './team.ts'
import { maintenance } from './maintenance.ts'
import { extensionLabels } from './extensions.ts'
import { usageLabels } from '../analytics/labels.ts'
import { mapLabels } from '../analytics/mapLabels.ts'
import { chartLabels } from '../analytics/chartLabels.ts'
import { authLabels } from './auth.ts'
import { access } from './access.ts'
import { reasoning } from './reasoning.ts'
import { media } from '../../i18n/media.ts'
import { common } from '../../i18n/common.ts'
import { chat } from './chat.ts'
import { settings } from './settings.ts'
import { board } from './board.ts'
import { graph } from './graph.ts'
import { project } from './project.ts'
import { events } from './events.ts'
export const catalog = {
  ...manualTask,
  ...chats,
  ...nineRouter,
  ...maintenance,
  ...common,
  ...chat,
  ...team,
  ...settings,
  ...board,
  ...graph,
  ...project,
  ...events,
  ...media,
  ...reasoning,
  ...authLabels,
  ...access,
  ...extensionLabels,
  ...usageLabels,
  ...mapLabels,
  ...chartLabels,
}
