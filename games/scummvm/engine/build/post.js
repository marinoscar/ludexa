// Workaround kept from ScummVM's own shell (emscripten PR 9803): mouse events stop after a context switch.
/*global JSEvents*/
JSEvents.removeAllHandlersOnTarget = function () {};
