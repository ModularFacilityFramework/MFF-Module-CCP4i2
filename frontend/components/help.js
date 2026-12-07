// Core's user help (docs/help/ccp4i2/ in MFF-Module-Help-Documentation): a "?" that opens a help
// page, and hover tips from tips.md. An older core has neither, so both fall
// back to nothing (HelpTip then shows its children unchanged).
import manifest from '../../module.manifest.json';

export default function helpComponents(coreApi) {
  const ui = (coreApi && coreApi.ui) || {};
  const HelpIcon = ui.HelpIcon || (() => null);
  const HelpTip = ui.HelpTip || (({ children }) => children || null);
  return { HelpIcon, HelpTip, module: manifest.id };
}
