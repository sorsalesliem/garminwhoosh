import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

class GarminWhooshApp extends Application.AppBase {
    private var _view as GarminWhooshView?;

    function initialize() {
        AppBase.initialize();
    }

    function onStart(state as Dictionary?) as Void {
    }

    function onStop(state as Dictionary?) as Void {
    }

    function getInitialView() as [Views] or [Views, InputDelegates] {
        _view = new GarminWhooshView();
        var delegate = new GarminWhooshDelegate(_view);
        return [_view, delegate];
    }

    (:glance)
    function getGlanceView() as [GlanceView] or [GlanceView, GlanceViewDelegate] or Null {
        return [new GarminWhooshGlanceView()];
    }

    function onSettingsChanged() as Void {
        if (_view != null) {
            _view.refreshFromSettings();
        }
        WatchUi.requestUpdate();
    }
}
