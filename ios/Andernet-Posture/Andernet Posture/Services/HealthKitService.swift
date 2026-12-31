//
//  HealthKitService.swift
//  Andernet Posture
//
//  Created by Matt on 2/8/26.
//

import Foundation
@preconcurrency import HealthKit
import os.log

/// Errors specific to HealthKit operations.
enum HealthKitError: LocalizedError {
    case timeout
    case notAvailable
    case unauthorized
    
    var errorDescription: String? {
        switch self {
        case .timeout:
            return "HealthKit operation timed out"
        case .notAvailable:
            return "HealthKit is not available on this device"
        case .unauthorized:
            return "HealthKit access not authorized"
        }
    }
}

/// User demographics read from HealthKit for normative comparison.
struct UserDemographics: Sendable {
    let age: Int?
    let biologicalSex: HKBiologicalSex?
    let heightM: Double?
    let bodyMassKg: Double?

    var isMale: Bool? {
        switch biologicalSex {
        case .male: return true
        case .female: return false
        default: return nil
        }
    }
}

/// Protocol for HealthKit integration.
protocol HealthKitService {
    var isAvailable: Bool { get }

    /// Request authorization to read/write relevant HealthKit data types.
    func requestAuthorization() async throws

    /// Write session metrics to HealthKit.
    ///
    /// Pass values in the units that `GaitSession` stores. The service converts them to the
    /// units HealthKit expects, so callers must not convert first.
    func saveSession(
        steps: Int,
        walkingSpeed: Double?,         // m/s
        strideLengthM: Double?,        // meters, one stride = two steps
        asymmetryPercent: Double?,     // 0–100
        doubleSupportPercent: Double?, // 0–100
        distance: Double?,             // meters
        start: Date,
        end: Date
    ) async throws

    /// Read step count for a date range.
    func fetchSteps(from start: Date, to end: Date) async throws -> Double

    /// Read walking speed samples for a date range.
    func fetchWalkingSpeed(from start: Date, to end: Date) async throws -> [HKQuantitySample]

    /// Read user demographics (age, sex, height, weight) for normative comparison.
    func fetchDemographics() async throws -> UserDemographics

    /// Read daily step count average over the last N days.
    func fetchAverageDailySteps(days: Int) async throws -> Double

    /// Save a 6-Minute Walk Test distance to HealthKit.
    func saveSixMWTDistance(_ distanceM: Double, date: Date) async throws

    /// Read recent walking asymmetry samples over the last N days.
    func fetchRecentWalkingAsymmetry(days: Int) async throws -> [HKQuantitySample]

    /// Read recent double-support time samples over the last N days.
    func fetchRecentDoubleSupportTime(days: Int) async throws -> [HKQuantitySample]
}

// MARK: - Default Implementation

final class DefaultHealthKitService: HealthKitService {

    private let store = HKHealthStore()

    // MARK: Demographic Cache

    private var cachedDemographics: UserDemographics?
    private var demographicsCacheTimestamp: Date?

    var isAvailable: Bool {
        HKHealthStore.isHealthDataAvailable()
    }

    // MARK: Shared types

    private var readTypes: Set<HKObjectType> {
        let types: [HKObjectType] = [
            HKQuantityType(.stepCount),
            HKQuantityType(.walkingSpeed),
            HKQuantityType(.walkingStepLength),
            HKQuantityType(.walkingAsymmetryPercentage),
            HKQuantityType(.walkingDoubleSupportPercentage),
            HKQuantityType(.height),
            HKQuantityType(.bodyMass),
            HKQuantityType(.distanceWalkingRunning),
            HKQuantityType(.sixMinuteWalkTestDistance),
            HKCharacteristicType(.biologicalSex),
            HKCharacteristicType(.dateOfBirth)
        ]
        return Set(types)
    }

    private var writeTypes: Set<HKSampleType> {
        let types: [HKQuantityType] = [
            .init(.stepCount),
            .init(.walkingSpeed),
            .init(.walkingStepLength),
            .init(.distanceWalkingRunning),
            .init(.sixMinuteWalkTestDistance),
            .init(.walkingAsymmetryPercentage),
            .init(.walkingDoubleSupportPercentage)
        ]
        return Set(types)
    }

    // MARK: Authorization

    func requestAuthorization() async throws {
        guard isAvailable else {
            AppLogger.healthKit.warning("HealthKit not available on this device")
            return
        }
        try await store.requestAuthorization(toShare: writeTypes, read: readTypes)
        AppLogger.healthKit.info("HealthKit authorization requested")
    }

    // MARK: Write

    func saveSession(
        steps: Int,
        walkingSpeed: Double?,
        strideLengthM: Double?,
        asymmetryPercent: Double?,
        doubleSupportPercent: Double?,
        distance: Double?,
        start: Date,
        end: Date
    ) async throws {
        let hkToken = PerformanceMonitor.begin(.healthKitSave)
        defer { PerformanceMonitor.end(hkToken) }

        let samples = Self.makeSessionSamples(
            steps: steps,
            walkingSpeed: walkingSpeed,
            strideLengthM: strideLengthM,
            asymmetryPercent: asymmetryPercent,
            doubleSupportPercent: doubleSupportPercent,
            distance: distance,
            start: start,
            end: end
        )
        guard !samples.isEmpty else { return }

        // Retry with exponential backoff on transient failures
        try await saveWithRetry(samples)
        AppLogger.healthKit.info("Saved \(samples.count) HealthKit sample(s)")
    }

    /// Metadata key that marks samples written with the corrected units (version 2).
    /// Samples from this app without it may hold a stride saved as a step length, or an
    /// asymmetry 100 times too high. The step length value alone can't show which it is.
    nonisolated static let gaitUnitsVersionKey = "GaitUnitsVersion"
    nonisolated static let gaitUnitsVersion = 2

    /// Builds the samples for one session, without saving them. Kept separate from the
    /// save so that tests can check each value and unit without a HealthKit store.
    nonisolated static func makeSessionSamples(
        steps: Int,
        walkingSpeed: Double?,
        strideLengthM: Double?,
        asymmetryPercent: Double?,
        doubleSupportPercent: Double?,
        distance: Double?,
        start: Date,
        end: Date
    ) -> [HKQuantitySample] {
        var samples: [HKQuantitySample] = []

        func add(_ identifier: HKQuantityTypeIdentifier, _ unit: HKUnit, _ value: Double?) {
            guard let value, value > 0 else { return }
            samples.append(HKQuantitySample(
                type: HKQuantityType(identifier),
                quantity: HKQuantity(unit: unit, doubleValue: value),
                start: start,
                end: end,
                metadata: [gaitUnitsVersionKey: gaitUnitsVersion]
            ))
        }

        add(.stepCount, .count(), Double(steps))
        add(.walkingSpeed, HKUnit.meter().unitDivided(by: .second()), walkingSpeed)
        // HealthKit stores the length of one step; the app measures a stride, which is two.
        add(.walkingStepLength, .meter(), strideLengthM.map { $0 / 2 })
        add(.distanceWalkingRunning, .meter(), distance)
        add(.walkingAsymmetryPercentage, .percent(), healthKitFraction(fromPercent: asymmetryPercent))
        add(.walkingDoubleSupportPercentage, .percent(), healthKitFraction(fromPercent: doubleSupportPercent))

        return samples
    }

    /// `HKUnit.percent()` measures from 0.0 to 1.0, so 5% is 0.05. A value above 100% can't
    /// be right, so it returns nil and that sample is left out.
    nonisolated private static func healthKitFraction(fromPercent percent: Double?) -> Double? {
        guard let percent, percent <= 100 else { return nil }
        return percent / 100
    }

    // MARK: Read

    func fetchSteps(from start: Date, to end: Date) async throws -> Double {
        let fetchToken = PerformanceMonitor.begin(.healthKitFetch)
        defer { PerformanceMonitor.end(fetchToken) }

        let type = HKQuantityType(.stepCount)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end)

        return try await withThrowingTaskGroup(of: Double.self) { group in
            group.addTask { [store = self.store] in
                try await withCheckedThrowingContinuation { cont in
                    let query = HKStatisticsQuery(
                        quantityType: type,
                        quantitySamplePredicate: predicate,
                        options: .cumulativeSum
                    ) { _, result, error in
                        if let error { cont.resume(throwing: error); return }
                        let sum = result?.sumQuantity()?.doubleValue(for: .count()) ?? 0
                        cont.resume(returning: sum)
                    }
                    store.execute(query)
                }
            }
            
            // Timeout to prevent hanging indefinitely
            group.addTask {
                try await Task.sleep(for: .seconds(AppConfig.HealthKit.fetchTimeout))
                throw HealthKitError.timeout
            }
            
            guard let result = try await group.next() else {
                throw HealthKitError.timeout
            }
            group.cancelAll()
            return result
        }
    }

    func fetchWalkingSpeed(from start: Date, to end: Date) async throws -> [HKQuantitySample] {
        let type = HKQuantityType(.walkingSpeed)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
        let store = self.store

        return try await withCheckedThrowingContinuation { cont in
            let query = HKSampleQuery(
                sampleType: type,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [sort]
            ) { _, samples, error in
                if let error { cont.resume(throwing: error); return }
                cont.resume(returning: (samples as? [HKQuantitySample]) ?? [])
            }
            store.execute(query)
        }
    }

    // MARK: Demographics

    func fetchDemographics() async throws -> UserDemographics {
        // Return cached result if still valid
        if let cached = cachedDemographics,
           let ts = demographicsCacheTimestamp,
           Date().timeIntervalSince(ts) < AppConfig.HealthKit.demographicCacheTTL {
            AppLogger.healthKit.debug("Returning cached demographics")
            return cached
        }

        guard isAvailable else {
            return UserDemographics(age: nil, biologicalSex: nil, heightM: nil, bodyMassKg: nil)
        }

        // Biological sex
        let sex: HKBiologicalSex?
        do {
            sex = try store.biologicalSex().biologicalSex
        } catch {
            sex = nil
        }

        // Age from date of birth
        let age: Int?
        do {
            let dob = try store.dateOfBirthComponents()
            if let year = dob.year {
                let calendar = Calendar.current
                let now = calendar.dateComponents([.year], from: Date())
                age = (now.year ?? 0) - year
            } else {
                age = nil
            }
        } catch {
            age = nil
        }

        // Height (most recent)
        let height = try await fetchMostRecentQuantity(type: .init(.height), unit: .meter())

        // Body mass (most recent)
        let mass = try await fetchMostRecentQuantity(type: .init(.bodyMass), unit: .gramUnit(with: .kilo))

        let demographics = UserDemographics(age: age, biologicalSex: sex, heightM: height, bodyMassKg: mass)
        cachedDemographics = demographics
        demographicsCacheTimestamp = Date()
        return demographics
    }

    // MARK: Daily Steps Average

    func fetchAverageDailySteps(days: Int) async throws -> Double {
        let calendar = Calendar.current
        let end = Date()
        guard let start = calendar.date(byAdding: .day, value: -days, to: end) else { return 0 }
        let totalSteps = try await fetchSteps(from: start, to: end)
        return days > 0 ? totalSteps / Double(days) : 0
    }

    // MARK: 6MWT Save

    func saveSixMWTDistance(_ distanceM: Double, date: Date) async throws {
        guard distanceM > 0 else { return }
        let qty = HKQuantity(unit: .meter(), doubleValue: distanceM)
        let sample = HKQuantitySample(
            type: .init(.sixMinuteWalkTestDistance),
            quantity: qty,
            start: date.addingTimeInterval(-360),
            end: date
        )
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            store.save(sample) { _, error in
                if let error {
                    AppLogger.healthKit.error("Failed to save 6MWT distance: \(error.localizedDescription)")
                    cont.resume(throwing: error)
                } else {
                    AppLogger.healthKit.info("Saved 6MWT distance: \(distanceM, format: .fixed(precision: 1))m")
                    cont.resume()
                }
            }
        }
    }

    // MARK: Fetch Walking Asymmetry

    func fetchRecentWalkingAsymmetry(days: Int) async throws -> [HKQuantitySample] {
        let calendar = Calendar.current
        let end = Date()
        guard let start = calendar.date(byAdding: .day, value: -days, to: end) else { return [] }
        let type = HKQuantityType(.walkingAsymmetryPercentage)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)

        return try await withCheckedThrowingContinuation { cont in
            let query = HKSampleQuery(
                sampleType: type,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [sort]
            ) { _, samples, error in
                if let error { cont.resume(throwing: error); return }
                cont.resume(returning: (samples as? [HKQuantitySample]) ?? [])
            }
            store.execute(query)
        }
    }

    // MARK: Fetch Double Support Time

    func fetchRecentDoubleSupportTime(days: Int) async throws -> [HKQuantitySample] {
        let calendar = Calendar.current
        let end = Date()
        guard let start = calendar.date(byAdding: .day, value: -days, to: end) else { return [] }
        let type = HKQuantityType(.walkingDoubleSupportPercentage)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)

        return try await withCheckedThrowingContinuation { cont in
            let query = HKSampleQuery(
                sampleType: type,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [sort]
            ) { _, samples, error in
                if let error { cont.resume(throwing: error); return }
                cont.resume(returning: (samples as? [HKQuantitySample]) ?? [])
            }
            store.execute(query)
        }
    }

    // MARK: Private Helpers

    /// Retry a HealthKit save operation with exponential backoff.
    private func saveWithRetry(_ samples: [HKQuantitySample]) async throws {
        let maxRetries = AppConfig.HealthKit.saveMaxRetries
        let baseDelay = AppConfig.HealthKit.saveRetryBaseDelay
        let maxDelay = AppConfig.HealthKit.saveRetryMaxDelay

        for attempt in 0..<maxRetries {
            do {
                try await performSave(samples)
                return
            } catch let error as HealthKitError where error == .timeout {
                // Don't retry on timeout — already waited long enough
                throw error
            } catch {
                if attempt == maxRetries - 1 {
                    AppLogger.healthKit.error("HealthKit save failed after \(maxRetries) attempts: \(error.localizedDescription)")
                    throw error
                }
                let delay = min(baseDelay * pow(2.0, Double(attempt)), maxDelay)
                AppLogger.healthKit.warning("HealthKit save attempt \(attempt + 1) failed, retrying in \(delay, format: .fixed(precision: 1))s")
                try await Task.sleep(for: .seconds(delay))
            }
        }
    }

    /// Performs a single HealthKit save with timeout.
    private func performSave(_ samples: [HKQuantitySample]) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { [store = self.store] in
                try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
                    store.save(samples) { _, error in
                        if let error {
                            cont.resume(throwing: error)
                        } else {
                            cont.resume()
                        }
                    }
                }
            }

            group.addTask {
                try await Task.sleep(for: .seconds(AppConfig.HealthKit.saveTimeout))
                throw HealthKitError.timeout
            }

            try await group.next()
            group.cancelAll()
        }
    }

    private func fetchMostRecentQuantity(type: HKQuantityType, unit: HKUnit) async throws -> Double? {
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)
        let predicate = HKQuery.predicateForSamples(withStart: .distantPast, end: .now)

        return try await withCheckedThrowingContinuation { cont in
            let query = HKSampleQuery(
                sampleType: type,
                predicate: predicate,
                limit: 1,
                sortDescriptors: [sort]
            ) { _, samples, error in
                if let error { cont.resume(throwing: error); return }
                let value = (samples?.first as? HKQuantitySample)?
                    .quantity.doubleValue(for: unit)
                cont.resume(returning: value)
            }
            store.execute(query)
        }
    }
}
