import { AppBar, BottomNavigation, BottomNavigationAction, Box, Button, GlobalStyles, Paper, Toolbar } from '@mui/material';
import type { ReactElement } from 'react';
import { Link as RouterLink, Outlet, useLocation } from 'react-router-dom';

import { BrandLogo } from '../brand/BrandLogo';
import { CONSUMER_DESTINATIONS, destinationOf } from './navigation';
import { StatusChip } from './StatusChip';

/** The bottom bar's height; the page leaves room for it below 600 px. */
export const BOTTOM_BAR_HEIGHT = 64;

/** Visible keyboard focus everywhere in the consumer app (MUI's own ring is too faint on game colours). */
export const focusStyles = (
  <GlobalStyles
    styles={(theme) => ({
      ':focus-visible': { outline: `3px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
    })}
  />
);

/** "Skip to content": the first stop of the Tab key, visible only while focused. */
export function SkipLink({ target = 'main' }: { target?: string }): ReactElement {
  return (
    <Box
      component="a"
      href={`#${target}`}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(target)?.focus();
      }}
      sx={{
        position: 'absolute',
        left: 8,
        top: -100,
        zIndex: (theme) => theme.zIndex.tooltip + 1,
        px: 2,
        py: 1.5,
        borderRadius: 1,
        bgcolor: 'background.paper',
        color: 'text.primary',
        '&:focus': { top: 8 },
      }}
    >
      Skip to content
    </Box>
  );
}

/**
 * The consumer shell: the Ludexa lockup, the destinations in the top bar from
 * 600 px (the bottom bar below), the quiet status chip, and the page. Both bars
 * are in the page; CSS shows one, so there is no flash on the first paint.
 */
export function ConsumerShell(): ReactElement {
  const { pathname } = useLocation();
  const current = destinationOf(pathname);
  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      {focusStyles}
      <SkipLink />
      <AppBar position="sticky" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar sx={{ gap: { xs: 1, md: 2 }, minHeight: { xs: 56 }, px: { xs: 1.5, sm: 2 } }}>
          <Box
            component={RouterLink}
            to="/"
            aria-label="Ludexa, library"
            sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 48, minWidth: 48, flexShrink: 0, borderRadius: 1 }}
          >
            <BrandLogo variant="lockup" size={30} decorative />
          </Box>
          <Box
            component="nav"
            aria-label="Main"
            sx={{ display: { xs: 'none', sm: 'flex' }, gap: { sm: 0, md: 0.5 }, flexShrink: 1, minWidth: 0 }}
          >
            {CONSUMER_DESTINATIONS.map(({ key, label, path, Icon }) => (
              <Button
                key={key}
                component={RouterLink}
                to={path}
                color={current === key ? 'primary' : 'inherit'}
                aria-current={current === key ? 'page' : undefined}
                startIcon={<Icon aria-hidden />}
                sx={{
                  minHeight: 48,
                  px: { sm: 1, md: 1.5 },
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  fontWeight: current === key ? 700 : 500,
                  '& .MuiButton-startIcon': { mr: { sm: 0.5, md: 1 }, display: { sm: 'none', md: 'inherit' } },
                }}
              >
                {label}
              </Button>
            ))}
          </Box>
          <Box sx={{ flex: 1 }} />
          <StatusChip />
        </Toolbar>
      </AppBar>
      <Box
        component="main"
        id="main"
        tabIndex={-1}
        sx={{
          flex: 1,
          width: '100%',
          maxWidth: 1200,
          mx: 'auto',
          px: { xs: 2, sm: 3 },
          pt: { xs: 2, sm: 3 },
          pb: { xs: `${BOTTOM_BAR_HEIGHT + 16}px`, sm: 4 },
          outline: 'none',
        }}
      >
        <Outlet />
      </Box>
      <Paper
        component="nav"
        aria-label="Main"
        elevation={8}
        sx={{ display: { xs: 'block', sm: 'none' }, position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: (theme) => theme.zIndex.appBar, pb: 'env(safe-area-inset-bottom)' }}
      >
        <BottomNavigation showLabels value={current} sx={{ height: BOTTOM_BAR_HEIGHT }}>
          {CONSUMER_DESTINATIONS.map(({ key, label, compactLabel, path, Icon }) => (
            <BottomNavigationAction
              key={key}
              value={key}
              label={compactLabel}
              aria-label={label}
              aria-current={current === key ? 'page' : undefined}
              icon={<Icon aria-hidden />}
              component={RouterLink}
              to={path}
              sx={{ minWidth: 0, minHeight: 48, px: 0.5, '& .MuiBottomNavigationAction-label, & .MuiBottomNavigationAction-label.Mui-selected': { whiteSpace: 'nowrap', fontSize: '0.75rem' } }}
            />
          ))}
        </BottomNavigation>
      </Paper>
    </Box>
  );
}
