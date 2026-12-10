import React, { useState, useEffect } from 'react';
import { useAuth } from "@/components/context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
    FileText,
    Download,
    Calendar,
    CreditCard,
    TrendingUp,
    AlertCircle,
    CheckCircle2
} from "lucide-react";
import { toast } from "sonner";
import apiClient from "@/lib/apiClient";
import { isLifetimeSubscription } from "@/lib/subscriptionApi";

export default function SubscriptionAnalytics() {
    const { user } = useAuth();
    const [loading, setLoading] = useState(true);
    const [analytics, setAnalytics] = useState(null);
    const [invoices, setInvoices] = useState([]);
    const [autopayStatus, setAutopayStatus] = useState(null);

    useEffect(() => {
        if (user) {
            fetchAnalytics();
            fetchInvoices();
            fetchAutopayStatus();
        }
    }, [user]);

    const fetchAnalytics = async () => {
        try {
            const { data } = await apiClient.get('/subscriptions/my-analytics');
            setAnalytics(data);
        } catch (error) {
            console.error('Error fetching analytics:', error);
            toast.error('Failed to load subscription analytics');
        }
    };

    const fetchInvoices = async () => {
        try {
            const { data } = await apiClient.get('/subscriptions/my-invoices');
            setInvoices(data);
        } catch (error) {
            console.error('Error fetching invoices:', error);
        } finally {
            setLoading(false);
        }
    };

    const fetchAutopayStatus = async () => {
        try {
            const { data } = await apiClient.get('/subscriptions/autopay/status');
            setAutopayStatus(data);
        } catch (error) {
            console.error('Error fetching autopay status:', error);
        }
    };

    const handleDownloadInvoice = async (invoiceId, invoiceNumber) => {
        try {
            const response = await apiClient.get(`/subscriptions/invoice/${invoiceId}/download`, {
                responseType: 'blob'
            });

            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${invoiceNumber}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();

            toast.success('Invoice downloaded successfully');
        } catch (error) {
            console.error('Error downloading invoice:', error);
            toast.error('Failed to download invoice');
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
            </div>
        );
    }

    const currentSubscription = analytics?.currentSubscription;
    const lifetime = isLifetimeSubscription(currentSubscription);
    const daysRemaining = currentSubscription && !lifetime ? Math.ceil(
        (new Date(currentSubscription.end_date) - new Date()) / (1000 * 60 * 60 * 24)
    ) : 0;

    return (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
            {/* Header */}
            <div>
                <h1 className="text-3xl font-bold text-foreground">Subscription & Billing</h1>
                <p className="text-subtle mt-1">Manage your subscription, view invoices, and track your usage</p>
            </div>

            {/* Overview Stats */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <Card>
                    <CardContent className="p-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-sm font-medium text-subtle">Current Plan</p>
                                <p className="text-2xl font-bold text-foreground mt-1">
                                    {currentSubscription?.plan_type || 'Free'}
                                    {lifetime && <Badge className="ml-2 align-middle bg-premium-muted text-premium-muted-foreground">Lifetime</Badge>}
                                </p>
                            </div>
                            <div className="p-3 bg-premium-muted rounded-full">
                                <CreditCard className="w-6 h-6 text-primary" />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardContent className="p-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-sm font-medium text-subtle">Total Spent</p>
                                <p className="text-2xl font-bold text-foreground mt-1">
                                    {analytics?.totalSpent || 0}
                                </p>
                            </div>
                            <div className="p-3 bg-buy-muted rounded-full">
                                <TrendingUp className="w-6 h-6 text-buy-muted-foreground" />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardContent className="p-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-sm font-medium text-subtle">Days Remaining</p>
                                <p className="text-2xl font-bold text-foreground mt-1">{lifetime ? 'Never expires' : daysRemaining}</p>
                            </div>
                            <div className="p-3 bg-premium-muted rounded-full">
                                <Calendar className="w-6 h-6 text-primary" />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {!lifetime && (
                <Card>
                    <CardContent className="p-6">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-sm font-medium text-subtle">Auto-renew</p>
                                <p className="text-2xl font-bold text-foreground mt-1">
                                    {autopayStatus?.autopayEnabled ? 'ON' : 'OFF'}
                                </p>
                            </div>
                            <div className={`p-3 rounded-full ${autopayStatus?.autopayEnabled ? 'bg-buy-muted' : 'bg-surface-2'}`}>
                                {autopayStatus?.autopayEnabled ? (
                                    <CheckCircle2 className="w-6 h-6 text-buy-muted-foreground" />
                                ) : (
                                    <AlertCircle className="w-6 h-6 text-subtle" />
                                )}
                            </div>
                        </div>
                    </CardContent>
                </Card>
                )}
            </div>

            {/* Current Subscription Details */}
            {currentSubscription && (
                <Card>
                    <CardHeader>
                        <CardTitle>Current Subscription</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <p className="text-sm text-subtle">Plan Name</p>
                                <p className="text-lg font-semibold">{currentSubscription.plan_type}</p>
                            </div>
                            <div>
                                <p className="text-sm text-subtle">Billing Cycle</p>
                                <p className="text-lg font-semibold capitalize">{currentSubscription.billing_cycle || 'Monthly'}</p>
                            </div>
                            <div>
                                <p className="text-sm text-subtle">Start Date</p>
                                <p className="text-lg font-semibold">
                                    {new Date(currentSubscription.start_date).toLocaleDateString()}
                                </p>
                            </div>
                            <div>
                                <p className="text-sm text-subtle">End Date</p>
                                <p className="text-lg font-semibold">
                                    {lifetime ? 'Never expires' : new Date(currentSubscription.end_date).toLocaleDateString()}
                                </p>
                            </div>
                        </div>

                        {!lifetime && (
                        <div>
                            <div className="flex justify-between text-sm mb-2">
                                <span className="text-subtle">Subscription Progress</span>
                                <span className="font-medium">{daysRemaining} days remaining</span>
                            </div>
                            <Progress
                                value={((daysRemaining / 30) * 100)}
                                className="h-2"
                            />
                        </div>
                        )}

                        {!lifetime && autopayStatus?.cancelAtPeriodEnd && (
                            <div className="bg-hold-muted border-2 border-hold/30 rounded-lg p-4">
                                <div className="flex items-start gap-3">
                                    <AlertCircle className="w-5 h-5 text-hold-muted-foreground mt-0.5 flex-shrink-0" />
                                    <div>
                                        <h4 className="font-semibold text-hold-muted-foreground">Subscription Cancelled</h4>
                                        <p className="text-sm text-hold-muted-foreground mt-1">
                                            Your subscription will end on {new Date(currentSubscription.end_date).toLocaleDateString()}.
                                            You can reactivate it anytime before the end date.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
            )}

            {/* Invoice History */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <FileText className="w-5 h-5" />
                        Invoice History
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {invoices.length === 0 ? (
                        <div className="text-center py-8 text-muted-foreground">
                            <FileText className="w-12 h-12 mx-auto text-muted-foreground mb-2" />
                            <p>No invoices yet</p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full">
                                <thead>
                                    <tr className="border-b">
                                        <th className="text-left py-3 px-4 text-sm font-semibold text-subtle">Invoice #</th>
                                        <th className="text-left py-3 px-4 text-sm font-semibold text-subtle">Date</th>
                                        <th className="text-left py-3 px-4 text-sm font-semibold text-subtle">Plan</th>
                                        <th className="text-right py-3 px-4 text-sm font-semibold text-subtle">Amount</th>
                                        <th className="text-center py-3 px-4 text-sm font-semibold text-subtle">Status</th>
                                        <th className="text-center py-3 px-4 text-sm font-semibold text-subtle">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {invoices.map((invoice) => (
                                        <tr key={invoice.id} className="border-b hover:bg-surface-2">
                                            <td className="py-3 px-4 text-sm font-medium text-foreground">
                                                {invoice.invoice_number}
                                            </td>
                                            <td className="py-3 px-4 text-sm text-subtle">
                                                {new Date(invoice.issued_date).toLocaleDateString()}
                                            </td>
                                            <td className="py-3 px-4 text-sm text-subtle">
                                                {invoice.plan_name}
                                            </td>
                                            <td className="py-3 px-4 text-sm text-right font-medium text-foreground">
                                                {parseFloat(invoice.total_amount).toFixed(2)}
                                            </td>
                                            <td className="py-3 px-4 text-center">
                                                <Badge className={invoice.status === 'paid' ? 'bg-buy-muted text-buy-muted-foreground' : 'bg-surface-2 text-subtle'}>
                                                    {invoice.status}
                                                </Badge>
                                            </td>
                                            <td className="py-3 px-4 text-center">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => handleDownloadInvoice(invoice.id, invoice.invoice_number)}
                                                    className="flex items-center gap-1"
                                                >
                                                    <Download className="w-3 h-3" />
                                                    Download
                                                </Button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
