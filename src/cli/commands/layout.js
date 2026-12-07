import { register } from '../router.js';
import * as core from '../../core/ui.js';

register('layout', {
  description: 'Layout tools (list, switch, rename, clone, favorite)',
  subcommands: new Map([
    ['list', {
      description: 'List saved chart layouts',
      handler: () => core.layoutList(),
    }],
    ['switch', {
      description: 'Switch to a saved layout by name or ID',
      handler: (opts, positionals) => {
        if (!positionals[0]) throw new Error('Layout name required. Usage: tv layout switch "My Layout"');
        return core.layoutSwitch({ name: positionals.join(' ') });
      },
    }],
    ['rename', {
      description: 'Rename a layout: tv layout rename "New name" [--layout "Current name or ID"]',
      options: {
        layout: { type: 'string', short: 'l', description: 'Layout to rename: name or ID (default: active layout)' },
      },
      handler: (opts, positionals) => {
        if (!positionals[0]) throw new Error('New name required. Usage: tv layout rename "New name" [--layout "Current name"]');
        return core.layoutRename({ name: opts.layout, new_name: positionals.join(' ') });
      },
    }],
    ['favorite', {
      description: 'Add a layout to favorites (or --remove): tv layout favorite "Layout name or ID" [--remove]',
      options: {
        remove: { type: 'boolean', description: 'Remove from favorites instead of adding' },
      },
      handler: (opts, positionals) => {
        if (!positionals[0]) throw new Error('Layout name required. Usage: tv layout favorite "Layout name" [--remove]');
        return core.layoutFavorite({ name: positionals.join(' '), favorite: !opts.remove });
      },
    }],
    ['clone', {
      description: 'Duplicate a layout: tv layout clone "Copy name" [--layout "Source name or ID"]',
      options: {
        layout: { type: 'string', short: 'l', description: 'Layout to clone: name or ID (default: active layout)' },
      },
      handler: (opts, positionals) => {
        if (!positionals[0]) throw new Error('New name required. Usage: tv layout clone "Copy name" [--layout "Source name"]');
        return core.layoutClone({ name: opts.layout, new_name: positionals.join(' ') });
      },
    }],
  ]),
});
