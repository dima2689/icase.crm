import {
  Button,
  Card,
  createTheme,
  Drawer,
  Modal,
  NumberInput,
  Paper,
  Select,
  TextInput,
} from '@mantine/core';

export const crmTheme = createTheme({
  primaryColor: 'blue',
  fontFamily:
    "'Montserrat', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  fontFamilyMonospace:
    "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  headings: {
    fontFamily:
      "'Montserrat', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    fontWeight: '700',
  },
  defaultRadius: 'md',
  components: {
    Paper: Paper.extend({
      defaultProps: {
        radius: 'md',
      },
      styles: {
        root: {
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        },
      },
    }),
    Card: Card.extend({
      defaultProps: {
        radius: 'md',
        bg: '#FFFFFF',
      },
      styles: {
        root: {
          border: '1px solid #E2E8F0',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        },
      },
    }),
    Modal: Modal.extend({
      defaultProps: {
        radius: 'md',
        overlayProps: { backgroundOpacity: 0.45, blur: 2 },
      },
      styles: {
        content: {
          backgroundColor: '#FFFFFF',
          maxWidth: '100%',
          boxSizing: 'border-box',
        },
        header: {
          backgroundColor: '#FFFFFF',
          borderBottom: '1px solid #F1F5F9',
          paddingRight: 18,
        },
        title: {
          minWidth: 0,
          flex: 1,
          marginRight: 8,
        },
        close: {
          flexShrink: 0,
        },
        body: {
          backgroundColor: '#FFFFFF',
          paddingTop: 14,
        },
      },
    }),
    Drawer: Drawer.extend({
      defaultProps: {
        overlayProps: { backgroundOpacity: 0.35, blur: 2 },
      },
      styles: {
        inner: {
          maxWidth: '100%',
          boxSizing: 'border-box',
        },
        content: {
          backgroundColor: '#FFFFFF',
          maxWidth: '100%',
          boxSizing: 'border-box',
          overflowX: 'hidden',
        },
        header: {
          backgroundColor: '#FFFFFF',
          borderBottom: '1px solid #F1F5F9',
          paddingLeft: 16,
          paddingRight: 20,
        },
        title: {
          minWidth: 0,
          flex: 1,
          marginRight: 8,
        },
        close: {
          flexShrink: 0,
        },
        body: {
          backgroundColor: '#FFFFFF',
          paddingTop: 14,
          paddingLeft: 16,
          paddingRight: 20,
          boxSizing: 'border-box',
          overflowX: 'hidden',
        },
      },
    }),
    Button: Button.extend({
      defaultProps: { radius: 'md' },
    }),
    TextInput: TextInput.extend({
      defaultProps: { radius: 'md' },
    }),
    NumberInput: NumberInput.extend({
      defaultProps: { radius: 'md' },
    }),
    Select: Select.extend({
      defaultProps: { radius: 'md' },
    }),
  },
});
