// One small TEST server for Ride2Geda. After a change, run `az bicep build --file main.bicep --outfile azuredeploy.json`:
// the "Deploy to Azure" button reads the JSON file.

@description('Your name, for your administrator account in the console.')
@minLength(2)
param adminName string

@description('Your email address. You sign in to the console with it.')
param adminEmail string

@description('Choose a password for the console, at least 12 characters. Keep it in a safe place.')
@secure()
@minLength(12)
param adminPassword string

@description('Choose six digits. Testers type them wherever the app or website asks for the code from a text message. Do not use 123456.')
@secure()
@minLength(6)
@maxLength(6)
param testSignInCode string

@description('The size of the server. If Azure says the size is not available, choose another one here or another region.')
@allowed([
  'Standard_B2als_v2'
  'Standard_B2ls_v2'
  'Standard_B2as_v2'
  'Standard_B2s_v2'
  'Standard_D2as_v5'
])
param serverSize string = 'Standard_B2als_v2'

@description('Leave as it is. The first part of the web address.')
@minLength(3)
@maxLength(40)
param siteName string = 'ride2geda-${take(uniqueString(resourceGroup().id), 6)}'

@description('Leave as it is. The version of the code to put online.')
param branch string = 'main'

@description('Leave as it is. Nobody needs this password: the server accepts no remote sign-in.')
@secure()
param serverPassword string = newGuid()

var location = resourceGroup().location
var name = 'ride2geda-test'

var siteHost = '${toLower(siteName)}.${location}.cloudapp.azure.com'
var bootstrap = join([
  '#!/bin/bash'
  'export BRANCH=$(echo ${base64(branch)} | base64 -d)'
  'export SITE_HOST=${siteHost}'
  'export ADMIN_NAME=$(echo ${base64(adminName)} | base64 -d)'
  'export ADMIN_EMAIL=$(echo ${base64(adminEmail)} | base64 -d)'
  'export ADMIN_PASSWORD=$(echo ${base64(adminPassword)} | base64 -d)'
  'export TEST_SIGN_IN_CODE=$(echo ${base64(testSignInCode)} | base64 -d)'
  loadTextContent('bootstrap.sh')
], '\n')

resource firewall 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: name
  location: location
  properties: {
    // Azure refuses everything else from the internet, remote sign-in included.
    securityRules: [
      {
        name: 'web'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: '*'
          sourceAddressPrefix: 'Internet'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRanges: ['80', '443', '8443']
        }
      }
    ]
  }
}

resource network 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: name
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.20.0.0/24'] }
    subnets: [
      {
        name: 'server'
        properties: {
          addressPrefix: '10.20.0.0/27'
          networkSecurityGroup: { id: firewall.id }
        }
      }
    ]
  }
}

resource address 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: name
  location: location
  sku: { name: 'Standard' }
  properties: {
    publicIPAllocationMethod: 'Static'
    dnsSettings: { domainNameLabel: toLower(siteName) }
  }
}

resource card 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: name
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'main'
        properties: {
          subnet: { id: network.properties.subnets[0].id }
          publicIPAddress: { id: address.id }
        }
      }
    ]
  }
}

resource server 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: name
  location: location
  properties: {
    hardwareProfile: { vmSize: serverSize }
    securityProfile: {
      securityType: 'TrustedLaunch'
      uefiSettings: { secureBootEnabled: true, vTpmEnabled: true }
    }
    storageProfile: {
      imageReference: {
        publisher: 'Canonical'
        offer: 'ubuntu-24_04-lts'
        sku: 'server'
        version: 'latest'
      }
      osDisk: {
        createOption: 'FromImage'
        diskSizeGB: 64
        managedDisk: { storageAccountType: 'StandardSSD_LRS' }
      }
    }
    osProfile: {
      computerName: name
      #disable-next-line adminusername-should-not-be-literal // It is not a secret, and nobody can sign in with it.
      adminUsername: 'ride2geda'
      adminPassword: 'R2g!${serverPassword}'
    }
    networkProfile: { networkInterfaces: [{ id: card.id }] }
    diagnosticsProfile: { bootDiagnostics: { enabled: true } }
  }
}

// Azure shows the deployment as finished only when this is done, and as failed when it fails.
resource install 'Microsoft.Compute/virtualMachines/extensions@2024-07-01' = {
  parent: server
  name: 'install'
  location: location
  properties: {
    publisher: 'Microsoft.Azure.Extensions'
    type: 'CustomScript'
    typeHandlerVersion: '2.1'
    autoUpgradeMinorVersion: true
    protectedSettings: { script: base64(bootstrap) }
  }
}

output website string = 'https://${siteHost}'
output console string = 'https://${siteHost}:8443'
output appServerAddress string = 'https://${siteHost}/v1'
