import ContentsButton from "../components/global/ContentsButton";
import ContentsDrawer from "../components/global/ContentsDrawer";
import DialogHeader from "../components/global/DialogHeader";
import Hint from "../components/global/Hint";
import LargeDialog from "../components/global/LargeDialog";
import MessageOutput from "../components/global/MessageOutput";
import Recess from "../components/global/Recess";
import RelativeDate from "../components/global/RelativeDate";
import RelativeTime from "../components/global/RelativeTime";
import SmallDialog from "../components/global/SmallDialog";
import SmoothReflow from "../components/global/SmoothReflow";
import SettingRow from "../components/settings/SettingRow";
import SettingsSection from "../components/settings/SettingsSection";
import Tooltip from "../components/global/Tooltip";

import * as settingsRegistry from "../settings/registry";
import * as sound from "../sound";

export default ({ Vue }) => {
  Vue.component("contents-button", ContentsButton);
  Vue.component("contents-drawer", ContentsDrawer);
  Vue.component("dialog-header", DialogHeader);
  Vue.component("hint", Hint);
  Vue.component("large-dialog", LargeDialog);
  Vue.component("message-output", MessageOutput);
  Vue.component("recess", Recess);
  Vue.component("relative-date", RelativeDate);
  Vue.component("relative-time", RelativeTime);
  Vue.component("setting-row", SettingRow);
  Vue.component("settings-section", SettingsSection);
  Vue.component("small-dialog", SmallDialog);
  Vue.component("smooth-reflow", SmoothReflow);
  Vue.component("tooltip", Tooltip);

  Vue.prototype.$settingsRegistry = settingsRegistry;
  Vue.prototype.$sound = sound;
  Vue.prototype.$scene3d = () =>
    import(/* webpackChunkName: "scene3d" */ "../scene3d");
};
