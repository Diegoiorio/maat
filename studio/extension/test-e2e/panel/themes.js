// The CSS variables VS Code puts on a webview for two built-in themes (Light Modern, Dark Modern): the ones the panel
// uses plus the common ones. Values copied from the themes; the default webview stylesheet is in panel-page.js.
'use strict';
(function () {
  const font = { '--vscode-font-family': '-apple-system, BlinkMacSystemFont, "Segoe WPC", "Segoe UI", "HelveticaNeue-Light", system-ui, "Ubuntu", "Droid Sans", sans-serif', '--vscode-font-size': '13px', '--vscode-font-weight': 'normal', '--vscode-editor-font-family': 'Consolas, "Courier New", monospace', '--vscode-editor-font-size': '14px' };
  window.__E2E_THEMES = {
    dark: {
      name: 'Dark Modern', kind: 'vscode-dark', vars: {
        ...font,
        '--vscode-editor-background': '#1f1f1f', '--vscode-editor-foreground': '#cccccc', '--vscode-foreground': '#cccccc', '--vscode-sideBar-background': '#181818',
        '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-list-inactiveSelectionBackground': '#37373d', '--vscode-panel-border': '#2b2b2b', '--vscode-widget-border': '#313131',
        '--vscode-descriptionForeground': '#9d9d9d', '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-textLink-foreground': '#4daafc', '--vscode-textPreformat-foreground': '#d0d0d0', '--vscode-textPreformat-background': '#3c3c3c',
        '--vscode-charts-blue': '#3794ff', '--vscode-charts-green': '#89d185', '--vscode-charts-yellow': '#cca700', '--vscode-charts-red': '#f14c4c', '--vscode-charts-purple': '#b180d7', '--vscode-charts-orange': '#d18616', '--vscode-terminal-ansiCyan': '#11a8cd',
        '--vscode-focusBorder': '#0078d4', '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#026ec1',
        '--vscode-editorHoverWidget-background': '#202020', '--vscode-editorHoverWidget-foreground': '#cccccc', '--vscode-editorHoverWidget-border': '#454545',
        '--vscode-notifications-background': '#1f1f1f', '--vscode-notifications-foreground': '#cccccc', '--vscode-notifications-border': '#2b2b2b',
        '--vscode-input-background': '#313131', '--vscode-input-foreground': '#cccccc', '--vscode-input-border': '#3c3c3c', '--vscode-input-placeholderForeground': '#989898',
        '--vscode-scrollbarSlider-background': 'rgba(121, 121, 121, 0.4)',
      },
    },
    light: {
      name: 'Light Modern', kind: 'vscode-light', vars: {
        ...font,
        '--vscode-editor-background': '#ffffff', '--vscode-editor-foreground': '#3b3b3b', '--vscode-foreground': '#3b3b3b', '--vscode-sideBar-background': '#f8f8f8',
        '--vscode-list-hoverBackground': '#f2f2f2', '--vscode-list-inactiveSelectionBackground': '#e4e6f1', '--vscode-panel-border': '#e5e5e5', '--vscode-widget-border': '#e5e5e5',
        '--vscode-descriptionForeground': '#3b3b3b', '--vscode-textCodeBlock-background': '#f8f8f8', '--vscode-textLink-foreground': '#005fb8', '--vscode-textPreformat-foreground': '#3b3b3b', '--vscode-textPreformat-background': '#0000001f',
        '--vscode-charts-blue': '#1a85ff', '--vscode-charts-green': '#388a34', '--vscode-charts-yellow': '#bf8803', '--vscode-charts-red': '#e51400', '--vscode-charts-purple': '#652d90', '--vscode-charts-orange': '#d18616', '--vscode-terminal-ansiCyan': '#0598bc',
        '--vscode-focusBorder': '#005fb8', '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#0258a8',
        '--vscode-editorHoverWidget-background': '#f8f8f8', '--vscode-editorHoverWidget-foreground': '#3b3b3b', '--vscode-editorHoverWidget-border': '#c8c8c8',
        '--vscode-notifications-background': '#ffffff', '--vscode-notifications-foreground': '#3b3b3b', '--vscode-notifications-border': '#e5e5e5',
        '--vscode-input-background': '#ffffff', '--vscode-input-foreground': '#3b3b3b', '--vscode-input-border': '#cecece', '--vscode-input-placeholderForeground': '#767676',
        '--vscode-scrollbarSlider-background': 'rgba(100, 100, 100, 0.4)',
      },
    },
  };
})();
