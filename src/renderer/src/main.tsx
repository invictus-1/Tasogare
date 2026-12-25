import './words'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@fontsource-variable/literata/opsz.css'
import '@fontsource-variable/literata/opsz-italic.css'
import './styles/tokens.css'
import './styles/app.css'
import './styles/themes.css'
import './styles/extras.css'
import './styles/horizons.css'
import './styles/acts.css'
import './afterglow/tokens.css'
import './afterglow/design.css'
import './afterglow/sky.css'
import './afterglow/insights.css'
import './pixel/pixel.css'
import './pixel/prints.css'
import './styles/soft.css'
import './styles/languages.css'
import { applyTheme, savedTheme } from './theme'
import { applyChatText, applyEmphasis, applyMotion } from './look'
import { applyExtras } from './extras'
import { watchPage } from './problems'

watchPage()
applyTheme(savedTheme())
applyMotion()
applyChatText()
applyEmphasis()
applyExtras()
import { createRoot } from 'react-dom/client'
import { App } from './components/App'
import { Broken } from './components/Broken'

createRoot(document.getElementById('root')!).render(
  <Broken>
    <App />
  </Broken>
)
