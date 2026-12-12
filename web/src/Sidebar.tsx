import { BroadcastIcon, FactoryIcon, KanbanIcon, ListChecksIcon, PlusIcon } from '@phosphor-icons/react';
import {
  Avatar, AvatarFallback, Badge, Field, FieldContent, FieldDescription, FieldLabel, Item, ItemContent, ItemDescription,
  ItemGroup, ItemMedia, ItemTitle, NativeSelect, NativeSelectOption, Sidebar, SidebarBrand, SidebarContent, SidebarGroup,
  SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge, SidebarMenuButton,
  SidebarMenuItem, SidebarNav, Stack, Switch, Text,
} from '@coditas-ai/sunset-ui';
import type { BoardResponse } from '../../shared/types.ts';
import { api } from './api.ts';
import { agentInitial, agentLabel } from './agents.ts';

export type View = 'board' | 'planning' | 'floor';

const ROSTER = [
  ['supervisor', 'Unblocks stuck tasks'],
  ['manager', 'Plans the work'],
  ['tester', 'Writes tests from the ticket'],
  ['builder', 'Writes the code'],
  ['reviewer', 'Checks against the rules'],
] as const;

export function FactorySidebar({ board, view, onView, onChange, onConnect }: {
  board: BoardResponse | null; view: View; onView: (v: View) => void; onChange: () => void; onConnect: () => void;
}) {
  const tickets = board?.tickets ?? [];
  const attention = tickets.filter((t) => t.column === 'attention').length;

  return (
    <Sidebar>
      <SidebarContent>
        <SidebarHeader>
          <SidebarBrand name="LongiFataka Factory" logo={<FactoryIcon weight="duotone" />} themeToggle={false} />
        </SidebarHeader>
        <SidebarNav>
          <SidebarGroup>
            <SidebarGroupLabel>Views</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive={view === 'board'} onClick={() => onView('board')} tooltip="Board"><KanbanIcon weight="duotone" /><span>Board</span></SidebarMenuButton>
                  {attention > 0 && <SidebarMenuBadge>{attention}</SidebarMenuBadge>}
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive={view === 'planning'} onClick={() => onView('planning')} tooltip="Backlog and sprints"><ListChecksIcon weight="duotone" /><span>Backlog and sprints</span></SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive={view === 'floor'} onClick={() => onView('floor')} tooltip="Factory Floor"><BroadcastIcon weight="duotone" /><span>Factory Floor</span></SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup>
            <SidebarGroupLabel>Projects</SidebarGroupLabel>
            <SidebarGroupAction aria-label="Connect GitHub repo" title="Connect GitHub repo" onClick={onConnect}><PlusIcon /></SidebarGroupAction>
            <SidebarGroupContent>
              {(board?.projects ?? []).length === 0 && <div className="side-pad"><Text size="sm" tone="muted">No repo connected yet.</Text></div>}
              <ItemGroup gap="none">
                {(board?.projects ?? []).map((p) => (
                  <Item size="xs" key={p.id}>
                    <ItemContent>
                      <ItemTitle>{p.name}</ItemTitle>
                      <ItemDescription lines={1}>
                        {p.remote ? p.remote.replace(/^https?:\/\/github.com\//, '').replace(/\.git$/, '') : 'local folder'} · {p.merge === 'auto' ? 'autonomous' : 'PR only'}{p.deployCommand ? ' · deploys' : ''}
                      </ItemDescription>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup>
            <SidebarGroupLabel>Factory</SidebarGroupLabel>
            <SidebarGroupContent>
              <div className="side-pad">
                <Stack gap={4}>
                  <Badge variant={board?.busy ? 'success' : 'secondary'} dot>{board?.busy ? 'Factory running' : 'Factory idle'}</Badge>
                  <Field orientation="horizontal">
                    <Switch id="autopilot" checked={board?.autopilot ?? false} onCheckedChange={(on) => api.settings({ autopilot: on }).then(onChange)} />
                    <FieldContent>
                      <FieldLabel htmlFor="autopilot">Autopilot</FieldLabel>
                      <FieldDescription>Take the next backlog ticket automatically</FieldDescription>
                    </FieldContent>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="backend">Model backend</FieldLabel>
                    <NativeSelect id="backend" fullWidth value={board?.backend ?? 'claude-cli'} onChange={(e) => api.settings({ backend: e.target.value }).then(onChange)}>
                      <NativeSelectOption value="claude-cli">Claude (dev only)</NativeSelectOption>
                      <NativeSelectOption value="opencode">Free models (OpenCode)</NativeSelectOption>
                    </NativeSelect>
                  </Field>
                </Stack>
              </div>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup>
            <SidebarGroupLabel>Agent team</SidebarGroupLabel>
            <SidebarGroupContent>
              <ItemGroup gap="none">
                {ROSTER.map(([role, desc]) => (
                  <Item size="xs" key={role}>
                    <ItemMedia><Avatar size="sm"><AvatarFallback>{agentInitial(role)}</AvatarFallback></Avatar></ItemMedia>
                    <ItemContent>
                      <ItemTitle>{agentLabel(role)}</ItemTitle>
                      <ItemDescription lines={1}>{desc}</ItemDescription>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarNav>
      </SidebarContent>
    </Sidebar>
  );
}
