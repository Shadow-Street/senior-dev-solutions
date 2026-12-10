import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/entities', () => ({
  AdCampaign: { list: vi.fn(), create: vi.fn() },
  Vendor: { list: vi.fn(), filter: vi.fn(), create: vi.fn() },
  User: {},
  CampaignBilling: { list: vi.fn() },
}))
vi.mock('../AdsMasterSwitch', () => ({ default: () => null }))
vi.mock('../../vendor/CreateCampaignForm', () => ({ default: ({ vendor }) => <p>form for {vendor.id}</p> }))

import { AdCampaign, Vendor, CampaignBilling } from '@/api/entities'
import AdManagement from '../AdManagement'

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} }

beforeEach(() => {
  vi.clearAllMocks()
  AdCampaign.list.mockResolvedValue([])
  CampaignBilling.list.mockResolvedValue([])
  Vendor.filter.mockResolvedValue([])
})

// Live bug (2026-12-10): every visit to the tab inserted an empty "approved" vendor row.
test('opening the tab never creates a vendor', async () => {
  Vendor.list.mockResolvedValue([])
  render(<AdManagement />)
  await waitFor(() => expect(Vendor.list).toHaveBeenCalled())
  await waitFor(() => expect(screen.getByText('Create Admin Campaign')).toBeInTheDocument())
  expect(Vendor.create).not.toHaveBeenCalled()
})

test('first admin campaign creates the platform vendor once, by name', async () => {
  Vendor.list.mockResolvedValue([])
  Vendor.create.mockResolvedValue({ id: 'v-new', name: 'Platform Admin' })
  render(<AdManagement />)
  fireEvent.click(await screen.findByText('Create Admin Campaign'))
  expect(await screen.findByText('form for v-new')).toBeInTheDocument()
  expect(Vendor.create).toHaveBeenCalledTimes(1)
  expect(Vendor.create).toHaveBeenCalledWith({ name: 'Platform Admin', status: 'approved' })
  expect(Vendor.filter).toHaveBeenCalledWith({ name: 'Platform Admin' }, 'name', 1)
})

test('a vendor missing from the page list is found by exact lookup, not created again', async () => {
  Vendor.list.mockResolvedValue([])
  Vendor.filter.mockResolvedValue([{ id: 'v-old', name: 'Platform Admin' }])
  render(<AdManagement />)
  fireEvent.click(await screen.findByText('Create Admin Campaign'))
  expect(await screen.findByText('form for v-old')).toBeInTheDocument()
  expect(Vendor.create).not.toHaveBeenCalled()
})

test('double-clicking creates the platform vendor only once', async () => {
  Vendor.list.mockResolvedValue([])
  let release
  Vendor.create.mockReturnValue(new Promise((r) => { release = () => r({ id: 'v-new', name: 'Platform Admin' }) }))
  render(<AdManagement />)
  const button = await screen.findByText('Create Admin Campaign')
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(Vendor.create).toHaveBeenCalledTimes(1))
  release()
  expect(await screen.findByText('form for v-new')).toBeInTheDocument()
  expect(Vendor.filter).toHaveBeenCalledTimes(1)
  expect(Vendor.create).toHaveBeenCalledTimes(1)
})

test('an existing platform vendor is reused', async () => {
  Vendor.list.mockResolvedValue([{ id: 'v-1', name: 'Platform Admin' }])
  render(<AdManagement />)
  fireEvent.click(await screen.findByText('Create Admin Campaign'))
  expect(await screen.findByText('form for v-1')).toBeInTheDocument()
  expect(Vendor.create).not.toHaveBeenCalled()
})
