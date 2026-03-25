import { getFastSellers, getHotKeywords, getArbitrageOpportunities, getAlerts, formatPrice, formatDuration } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const [fastSellers, hotKeywords, arbitrage, alerts] = await Promise.all([
    getFastSellers(undefined, 20).catch(() => []),
    getHotKeywords(undefined, 0.3).catch(() => []),
    getArbitrageOpportunities(20).catch(() => []),
    getAlerts(true).catch(() => []),
  ]);

  return (
    <main className="min-h-screen p-8">
      <div className="max-w-7xl mx-auto">
        <header className="mb-8">
          <h1 className="text-4xl font-bold text-gray-900 mb-2">Kijiji Tracker</h1>
          <p className="text-gray-600">Track listings, find fast sellers, and identify arbitrage opportunities</p>
        </header>

        {/* Alerts */}
        {alerts.length > 0 && (
          <section className="mb-8">
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
              <h2 className="text-lg font-semibold text-yellow-900 mb-2">🔔 Alerts ({alerts.length})</h2>
              <div className="space-y-2">
                {alerts.slice(0, 5).map((alert) => (
                  <div key={alert.id} className="text-sm text-yellow-800">
                    <span className="font-medium">{alert.title}:</span> {alert.message}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Fast Sellers */}
          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">⚡ Fast Sellers</h2>
            <div className="bg-white rounded-lg shadow">
              {fastSellers.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  No fast sellers yet. Check back after the first scrape runs.
                </div>
              ) : (
                <div className="divide-y divide-gray-200">
                  {fastSellers.map((item) => (
                    <div key={item.id} className="p-4 hover:bg-gray-50">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block"
                      >
                        <div className="flex justify-between items-start mb-1">
                          <h3 className="font-medium text-gray-900 flex-1 mr-2">{item.title}</h3>
                          <span className="text-lg font-semibold text-green-600">
                            {formatPrice(item.currentPrice)}
                          </span>
                        </div>
                        <div className="text-sm text-gray-600 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-orange-600">
                              {formatDuration(item.durationHours)}
                            </span>
                            <span>•</span>
                            <span>{item.city}</span>
                          </div>
                        </div>
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Hot Keywords */}
          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">🔥 Hot Keywords</h2>
            <div className="bg-white rounded-lg shadow">
              {hotKeywords.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  No keyword trends yet. Check back after analysis runs.
                </div>
              ) : (
                <div className="divide-y divide-gray-200">
                  {hotKeywords.slice(0, 10).map((kw) => (
                    <div key={kw.id} className="p-4">
                      <div className="flex justify-between items-center mb-1">
                        <h3 className="font-medium text-gray-900">{kw.keyword}</h3>
                        <span className="text-sm font-semibold text-orange-600">
                          {((kw.fastSellerRate || 0) * 100).toFixed(0)}% fast
                        </span>
                      </div>
                      <div className="text-sm text-gray-600">
                        {kw.totalListings} listings • {kw.city}
                        {kw.avgPrice && ` • avg ${formatPrice(kw.avgPrice)}`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Arbitrage Opportunities */}
          <section className="lg:col-span-2">
            <h2 className="text-2xl font-bold text-gray-900 mb-4">💰 Cross-City Arbitrage</h2>
            <div className="bg-white rounded-lg shadow">
              {arbitrage.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  No arbitrage opportunities found yet.
                </div>
              ) : (
                <div className="divide-y divide-gray-200">
                  {arbitrage.map((opp) => (
                    <div key={opp.id} className="p-4">
                      <div className="flex justify-between items-start mb-2">
                        <h3 className="font-medium text-gray-900">{opp.searchQuery}</h3>
                        <span className="text-lg font-semibold text-purple-600">
                          {opp.priceDiffPercent?.toFixed(0)}% diff
                        </span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-sm">
                        {opp.torontoAvgPrice && (
                          <div>
                            <span className="text-gray-600">Toronto:</span>{' '}
                            <span className="font-medium">{formatPrice(opp.torontoAvgPrice)}</span>
                          </div>
                        )}
                        {opp.vancouverAvgPrice && (
                          <div>
                            <span className="text-gray-600">Vancouver:</span>{' '}
                            <span className="font-medium">{formatPrice(opp.vancouverAvgPrice)}</span>
                          </div>
                        )}
                        {opp.montrealAvgPrice && (
                          <div>
                            <span className="text-gray-600">Montreal:</span>{' '}
                            <span className="font-medium">{formatPrice(opp.montrealAvgPrice)}</span>
                          </div>
                        )}
                        {opp.calgaryAvgPrice && (
                          <div>
                            <span className="text-gray-600">Calgary:</span>{' '}
                            <span className="font-medium">{formatPrice(opp.calgaryAvgPrice)}</span>
                          </div>
                        )}
                        {opp.ottawaAvgPrice && (
                          <div>
                            <span className="text-gray-600">Ottawa:</span>{' '}
                            <span className="font-medium">{formatPrice(opp.ottawaAvgPrice)}</span>
                          </div>
                        )}
                      </div>
                      <div className="mt-2 text-sm text-gray-600">
                        Buy in <span className="font-medium text-green-600">{opp.cheapestCity}</span>,
                        sell in <span className="font-medium text-blue-600">{opp.mostExpensiveCity}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <footer className="mt-12 text-center text-gray-500 text-sm">
          <p>Data updates every 4 hours • Analysis runs daily</p>
        </footer>
      </div>
    </main>
  );
}
